# Use cases

The reasons behind features, written down when they were decided, so the examples, the tutorials
and the getting-started guide (Phase 6 of `common-mono/docs/todo.md`) can tell the story behind
each API. One section per feature: the situation, what NestJS does, what Leyyo offers, what it
brings and why it is shaped this way.

## One row model for Cassandra, Bigtable, HBase and Azure Tables (2026-11-07)

**Situation.** A team keeps user profiles in Cassandra on premises and is asked to run the same
service on Google Cloud, where the store is Bigtable. The two clients have nothing in common: CQL
statements on one side, row mutations over gRPC on the other. The repository code is written
twice, and so are its tests.

**In NestJS.** There is no official module for any wide-column database. A team installs
`cassandra-driver`, `@google-cloud/bigtable` or `@azure/data-tables` and wraps each in a provider
of its own; HBase has no maintained Node.js client at all. Each client keeps its own API, its own
errors and its own idea of a row.

**What Leyyo offers.** One base, `WidecolumnBase`, with the model Bigtable, HBase and Azure Tables
share: tables of rows sorted by key, cells in column families. Four drivers implement it
(`@leyyo/widecolumn-cassandra`, which also covers ScyllaDB, Amazon Keyspaces, Cosmos DB for
Apache Cassandra and Astra; `-bigtable`; `-hbase`; `-azure`, which also covers Cosmos DB for
Table).

```ts
await db.createTable('users', ['profile', 'stats']);
await db.put('users', 'user-1', { profile: { name: 'Ada' }, stats: { visits: '3' } });
await db.find('users', 'user-1', { columns: ['profile:name'] });
await db.delete('users', 'user-1', ['stats']); // a family; no columns: the whole row
await db.scan('users', { prefix: 'user-', limit: 50 });
```

**What it brings.**

- The repository code is written once; moving from Cassandra to Bigtable is a change of setup.
- One `put` is one atomic write of the row on all four databases.
- What the model does not cover stays reachable: `native` gives the library's client, and
  Cassandra keeps CQL through `execute`.

**Why it is shaped this way.** The common API is the row model, not CQL: three of the four
databases speak it natively, and Cassandra holds it in a table of fixed shape
(`PRIMARY KEY ((key), family, qualifier)`), so a row is one partition and its write is atomic. A
cell holds text or bytes; encoding numbers or JSON is left to the application.

**widecolumn-u10**

## HBase without a Node.js client (2026-11-07)

**Situation.** A company runs HBase for years of event logs and wants a Node.js service to read
them. Node.js has no maintained Thrift or native HBase client.

**In NestJS.** The team calls HBase's REST server with `HttpService` and builds the URLs, the
base64 cell encoding and the error handling by hand.

**What Leyyo offers.** `@leyyo/widecolumn-hbase` speaks the REST server through `@leyyo/http` and
gives the same row model as the other drivers.

```ts
WidecolumnHbase.create('logs').configure({ url: 'http://hbase-rest:8080' }).attach();
```

**What it brings.**

- HBase becomes one more driver behind `WidecolumnBase`, with the same errors and the same tests.
- Credentials come only from `tokenProvider` or `basicAuth`; HBase is a third party of
  `HttpClient`, so no correlation id or token of the platform leaks to it.

**Why it is shaped this way.** The suite runs against a fake REST server in memory on every
build. A real HBase server has not run it yet (todo [8], `acc`): the `dajobe/hbase` image did not
start on an arm64 machine, so the statuses HBase gives for an unknown family and an empty scan are
what the fake assumes.

**widecolumn-u11**

## A scan that is refused where the keys have no order (2026-11-07)

**Situation.** A developer writes `scan('users', { prefix: 'user-' })` against Cassandra. Its
partitioner orders rows by a hash of the key, so a prefix or a key range cannot be read in order;
a hand-written "scan" turns into a full table read that looks right in tests and times out in
production.

**In NestJS.** Nothing stops it: each client is used directly, and the mistake shows up only under
load.

**What Leyyo offers.** Every driver says whether it can scan (`hasScan`). The Cassandra driver
sets it to `false`, and the base refuses `scan` before anything is sent, with a `DeveloperError`
(`leyyo.widecolumn.no-scan`) whose hint explains why.

**What it brings.**

- The wrong access pattern fails at the first call, on a developer machine, not under load.
- Code that must run on several databases can check `db.hasScan` and choose another path.

**widecolumn-u12**

## One set of errors for every wide-column database (2026-11-07, 429 since 2026-11-15)

**Situation.** Cassandra reports an overloaded node, Bigtable `RESOURCE_EXHAUSTED`, HBase a quota
exception and Azure a 429 or `ServerBusy`. A team that wants to retry throttled calls has to know
all four.

**In NestJS.** Library errors pass through as they are; an exception filter per library maps
them, if someone writes one.

**What Leyyo offers.** Six classes in `@leyyo/widecolumn`, mapped from every driver:
`WidecolumnUnavailableError` (503), `WidecolumnTimeoutError` (504), `WidecolumnQuotaError` (429),
`WidecolumnAuthenticationError`, `WidecolumnQueryError` and `WidecolumnDatabaseError`. Their
params are the connection name and the operation, never the values of the cells.

```ts
try {
  await db.put('users', key, cells);
} catch (e) {
  if (e instanceof WidecolumnQuotaError) {
    // throttled on any of the four databases: back off and retry
  }
  throw e;
}
```

**What it brings.**

- One retry policy and one error handler for every database.
- Only `WidecolumnUnavailableError` marks an optional connection down; a throttled or slow call
  fails alone and leaves the connection up.
- Throttling is a 429 in every Leyyo package (the user's decision of 2026-11-15), so a gateway or
  a client sees the same status whatever database is behind.

**widecolumn-u13**

## A memory database and a suite every driver passes (2026-11-07)

**Situation.** A team wants unit tests for code that writes rows, without a Cassandra cluster on
every laptop, and wants to know that a new driver behaves like the others.

**In NestJS.** There is no in-memory wide-column store; teams mock the client, and the mock
behaves as its author thought the database does.

**What Leyyo offers.** `@leyyo/widecolumn/testing` ships `WidecolumnMemory`, a database in the
process, and `widecolumnSuite` (of `@leyyo/widecolumn-testing`), the behaviour every driver must have. The suite runs against the
memory database on every build and against each server when its address is set; `gaps` names the
tests a target skips, with the reason.

```ts
widecolumnSuite(2, {
  attach: (name) => WidecolumnCassandra.create(name).configure(options).attach(),
  gaps: { '5.2': 'Cassandra has no column families; the table keeps any family' },
});
```

**What it brings.**

- Service tests run on the memory database, which behaves like the drivers because it passes the
  same suite.
- Differences between databases are written down in `gaps`, not discovered in production.
- Bigtable has passed it only on the emulator, Azure only on Azurite and Cassandra only on
  ScyllaDB; real accounts are still to come (todo [7], `acc`).

**widecolumn-u14**

## Reads that never run without an end (2026-11-07, wide rows since 2026-11-15)

**Situation.** A `scan` with a large `limit`, or a CQL query without one, reads millions of rows
into memory and takes the pod down. A wide Cassandra row read with one `execute` gives only its
first page, and the rest is lost without a word.

**In NestJS.** Limits are whatever each client does by default; nothing is shared.

**What Leyyo offers.** `maxScanRows` (100 000 by default) bounds every `scan`: a larger `limit` is
lowered to it, with a warning once per connection, as `pag.2.7` corrects a value out of range.
Cassandra's `execute` reads every page up to `executeMaxRows` and fails with
`WidecolumnQueryError` beyond it, and a `find` follows the pages of a wide partition to its end.
`timeoutMs` bounds each operation.

**What it brings.**

- No silent cut: a result is complete or the call fails.
- One option name for the same limit on every database; `0` turns a limit off.

**widecolumn-u15**

## Named connections in the lifecycle (2026-11-07)

**Situation.** A service talks to two Bigtable instances and one Cassandra cluster. Each needs to
open, close at shutdown, show up in health checks and in metrics.

**In NestJS.** A custom provider per connection, `onModuleInit` and `onApplicationShutdown` by
hand, a Terminus indicator and Prometheus metrics written for each.

**What Leyyo offers.** The `dsr` pattern of every Leyyo data source: `create(name)`,
`.configure(...)`, `.attach()`; the pool `widecolumns`; `@InjectWidecolumn`; `WidecolumnHost`
checks every connection's config at bootstrap, opens each on its first call (at bootstrap when it
is eager) and closes them at shutdown.

```ts
WidecolumnCassandra.create('profiles').configure(WIDECOLUMN_CASSANDRA_CONFIG).attach();

class ProfileService {
  @InjectWidecolumn(WidecolumnCassandra, 'profiles')
  accessor db!: WidecolumnCassandra;
}
```

**What it brings.**

- Every connection gets a health check (`widecolumn-<name>`) and the metrics
  `widecolumn_operations_total` and `widecolumn_operation_duration_seconds` without code.
- `widecolumns.hook(...)` tells a hook or a transport when a connection opened or closed, with
  the secrets of its config as digests.
- A connection named `profiles` reads `WIDECOLUMN_CASSANDRA_PROFILES_*`; nothing connects before
  bootstrap, and a connection that is not eager only on its first call.

**widecolumn-u16**

## A wide-column connection that opens on its first call (2026-11-27)

**Situation.** A service keeps its ride log in Cassandra and reads a Bigtable instance of events
only in a nightly job. Its pods start often; opening both at every start means loading
cassandra-driver and `@google-cloud/bigtable`, connecting to the cluster and checking the
instance, though most pods never touch the events before they are replaced.

**In NestJS.** A custom provider per connection connects in `onModuleInit` or on its first use,
written by hand; the library is imported with the module either way.

**What Leyyo offers.** A wide-column connection opens on its first call (`find`, `put`, `scan`,
`execute`, ...); its config is still read and checked at start, so a missing key stops the start.
The drivers load their library only when the connection opens and keep it out of their main entry
(`@leyyo/widecolumn-cassandra/sdk`, `-bigtable/sdk`, `-azure/sdk`). `.configure({ eager: true })`,
`WIDECOLUMN_{DRIVER}_EAGER` or `WIDECOLUMN_EAGER` opens it at bootstrap again where that matters
more. The memory database opens at bootstrap by default.

```ts
WidecolumnCassandra.create().configure(WIDECOLUMN_CASSANDRA_CONFIG).attach(); // opened by its first call
WidecolumnBigtable.create('events').configure(WIDECOLUMN_BIGTABLE_CONFIG).attach(); // WIDECOLUMN_BIGTABLE_EVENTS_EAGER=true to open it at start
```

**What it brings.**

- A pod that never uses a connection never connects nor loads its library; the start is shorter.
- The health check is `UP` (`connection: idle`) until the connection opens, so a connection nobody
  used yet never takes a pod out of traffic.
- Concurrent first calls share one open; a first open that fails costs that call, and the next
  call tries again.
- The cost moves to the first call: it pays the connect and the load, and a wrong secret shows
  there, not at start. `WIDECOLUMN_EAGER=true` brings the start-time check back without a code
  change.
- Migrations at start open only the connections they have steps for.
- A connection attached in a later hook of the start is migrated before it is seeded, before the
  application counts as running; one attached while it runs is warned of (2026-12-24).
- `connectionScope` (`process`, `request`) is in the options already, so a driver that opens a
  client per request on an edge runtime comes later without changing the API; the open on the
  first call stays as it is.

**widecolumn-u138** widecolumn-t134, widecolumn-t135, widecolumn-t136, widecolumn-t137,
widecolumn-t199, widecolumn-t200

**widecolumn-d141** widecolumn-t139 — `connectionScope: 'request'` on a driver that runs `process`
only: refused at attach, or at start when the options come from a config, never ignored.

**widecolumn-e143** widecolumn-t140 — A driver that lists `request` in its `connectionScopes` runs
per request, and a connection of that scope still opens on its first call, the memory database
too.

**widecolumn-d142** widecolumn-t140 — `eager` with `connectionScope: 'request'`: refused
(`leyyo.widecolumn.eager-request`), the option at attach, or `WIDECOLUMN_EAGER=true` at start;
never ignored.

## Versions and TTL (planned, todo [1], [2])

**Situation.** Wide-column databases can keep older versions of a cell and expire cells. Today a
family keeps one version, and these features are reached through `native`.

**What is planned.** Reading older versions and writing with a timestamp (todo [1]); a time to
live per cell or family (todo [2], not on Azure, which has none). Until then `native` gives each
library's own calls. Counters and conditional writes are done (`increment`, `putIf`, `deleteIf`).

**widecolumn-u17**

## Many rows at once (planned, todo [4], [5], [6])

**Situation.** Loading a feed of thousands of rows one `put` at a time, or reading a large range
up to `limit` and then starting again, is slow.

**What is planned.** `findMany(table, keys)` where the database has a multi-get (todo [4]), large
scans as a stream or page by page (todo [5]) and bulk writes of many rows in one call (todo [6]).
Today a large range is read in parts, starting each after the last key.

**widecolumn-u18**

## Locks across processes: `putIf` and `deleteIf` (2026-11-20)

**Situation.** Velo's rental fleet runs its nightly battery report in one of five pods, and the
migrations of its Cassandra tables in one pod at start. Each needs a lock that two pods never both
take, on the database the fleet already has.

**In NestJS.** Nothing of its own; a Redis lock (Redlock) beside the database, or the driver's own
API per database (an LWT in Cassandra, `checkAndMutateRow` in Bigtable), written by hand.

**What Leyyo offers.** `putIf(table, key, check, cells)` and `deleteIf(table, key, check)` on every
wide column connection: write or delete only while one cell holds a value (or is missing),
atomically, with each database's own primitive: a lightweight transaction, `checkAndMutateRow`,
HBase's check-and-put, an Azure ETag.

**What it brings.** One code for a lock on four databases, tested by one shared suite; the history of
`@leyyo/widecolumn-migrate` was guarded by a lease on it until 2026-12-02 (its lock is
`@leyyo/lock` now).

**widecolumn-u19**

## Migrations and seeds of a wide column database: `@leyyo/widecolumn-migrate` (2026-11-20)

**Situation.** The fleet's ride log lives in Cassandra: a table, a secondary index on the battery
level, demo rides in the test environment. They must ship with the code and run once.

**In NestJS.** cassandra-migrate or a hand-written runner; for Bigtable and HBase, scripts beside
the application.

**What Leyyo offers.** `widecolumnMigrations.define(...)` on every database, CQL files on Cassandra
(`migrations/cassandra/main/V001__rides.cql`, checksummed), the history in a `leyyo_migrations`
table, one pod at a time through `migrateLock` on `@leyyo/lock`, `leyyo migrate widecolumn --cassandra`,
`WIDECOLUMN_MIGRATE_ON_START` (`leyyo start --migrate`).

**What it brings.** The rules of the SQL and document migrations, one engine (`@leyyo/migrate`);
tables and Cassandra's indexes and views shipped with the code. A pod that does not run them reads
the history at start without the lock and warns when it holds a step the code lacks (a pod of an
older image on a newer schema; 2026-12-18, `WIDECOLUMN_MIGRATE_SHOULD_CHECK`).

**Why it is shaped this way.** CQL files only on Cassandra and steps in code everywhere (the user,
2026-11-20): Bigtable, HBase and Azure Tables have no statement language and no secondary indexes.
The lease it had until 2026-12-02 needed an atomic conditional write in the base API, so every
driver got one natively.

**widecolumn-u20** widecolumn-t170

## Counters: `increment` (2026-12-18)

**Situation.** Velo counts the rides of each bike and the visits of each station page in the
wide-column database it already has, from many pods at once; a read, an add and a write lose
counts when two pods do it together.

**In NestJS.** Nothing of its own; each driver's API by hand (`ReadModifyWriteRow` on Bigtable, a
counter table on Cassandra, an ETag loop on Azure Tables), each with its own encoding.

**What Leyyo offers.** `increment(table, key, column, by)` on every wide-column connection: the new
value as a `bigint`, a missing cell from 0, the cell as a signed 64-bit big-endian integer
(`widecolumnCounter`). Bigtable adds in the database; the other drivers read the cell and write it
back with `putIf` on the value read, again while another writer won.

**What it brings.** One counter API and one encoding on five databases, tested by one shared suite:
increments at once all count, a cell that holds text is refused instead of being overwritten.

**widecolumn-u169** widecolumn-t165, widecolumn-t166, widecolumn-t167, widecolumn-t168

## Versions and timestamps: `findVersions`, `timestampMs`, `maxVersions` (2026-12-23)

**Situation.** Velo keeps the last positions a bike reported in the wide-column database of the
fleet: the three newest per bike, each at the time the bike measured it, not the time the message
reached a pod. Messages arrive late and out of order.

**In NestJS.** Nothing of its own; each driver's API by hand: `USING TIMESTAMP` in CQL, a cell with
a `timestamp` and a `cellLimit` filter on Bigtable, `timestamp` and `?v=` on the HBase REST
server, each with its own unit (micro or milliseconds).

**What Leyyo offers.** `createTable(table, [{ name, maxVersions: 3 }])`, `put(table, key, cells,
{ timestampMs })` and `findVersions(table, key, { maxVersions })`: the versions of each cell with
their timestamps, the newest first, in milliseconds everywhere. `find` stays the latest value. A
database without the feature says so (`hasTimestamps`, `hasVersions`) and refuses it by name
(`leyyo.widecolumn.no-timestamps`, `no-versions`), never by ignoring it.

**What it brings.** A late message never overwrites a newer position, on four databases with one
code and one unit; on Bigtable a version the garbage collection has not removed yet is still
never read.

**widecolumn-u186** widecolumn-t172, widecolumn-t173, widecolumn-t174, widecolumn-t178,
widecolumn-t179, widecolumn-t180, widecolumn-t181, widecolumn-t183

## Time to live: `ttlSeconds` of a family and of a write (2026-12-23)

**Situation.** Velo keeps the unlock codes of a ride for an hour and the raw telemetry of a bike
for thirty days; after that the rows must be gone without a job that deletes them.

**In NestJS.** Nothing of its own; `USING TTL` in CQL, a garbage collection rule on Bigtable, `TTL`
in an HBase schema, a scheduled delete on Azure Tables.

**What Leyyo offers.** `createTable(table, [{ name, ttlSeconds }])` where the database expires by
family (Bigtable, HBase), `put(table, key, cells, { ttlSeconds })` where it expires by write
(Cassandra); the memory database has both. The flags `hasFamilyTtl` and `hasCellTtl` say which, and
the other form is refused with the fix that names the one the database has
(`leyyo.widecolumn.no-family-ttl`, `no-cell-ttl`); Azure Table Storage has neither.

**What it brings.** A cell past its time is never read, also on Bigtable while its garbage
collection has not run; a time to live of 0, which the databases read in opposite ways, is refused.

**widecolumn-u187** widecolumn-t175, widecolumn-t176, widecolumn-t177, widecolumn-t182

- **widecolumn-e190** widecolumn-t46, widecolumn-t189 — a prefix scan of HBase gives only the keys
  of the prefix: the REST scanner's own prefix (`/<table>/<prefix>*`) reads on to the end of the
  table on HBase 2.1, so the driver sends the prefix as a range of keys.
