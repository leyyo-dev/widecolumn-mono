# Later phases

- **Versions and timestamps**: reading older versions of a cell, writing with a timestamp, the
  number of versions a family keeps (one today, set by `createTable`).
- **TTL**: a time to live per cell or per family (Cassandra `USING TTL`, the GC rules of Bigtable,
  `TTL` of an HBase family); Azure Table Storage has none.
- **Counters and conditional writes**: `increment` (Bigtable `ReadModifyWriteRow`, HBase
  increments, Cassandra counter tables) and check-and-put (Bigtable `CheckAndMutateRow`, HBase
  `checkAndPut`, Cassandra lightweight transactions).
- **Reading many rows by key**: `findMany(table, keys)` in one call where the database has one.
- **Streams and pages**: large scans as a stream or page by page; `scan` reads up to `limit` rows
  today.
- **Bulk writes**: many rows in one call (Bigtable `mutateRows`, HBase multi-row cell sets);
  `put` writes one row.
- **Real accounts**: Bigtable has run only on the emulator, Azure only on Azurite, Cassandra only
  on ScyllaDB; run their suites once credentials or a cluster exist (`WIDECOLUMN_BIGTABLE_PROJECT_ID`
  and `_INSTANCE_ID` without `_API_ENDPOINT`, `WIDECOLUMN_AZURE_CONNECTION_STRING`,
  `WIDECOLUMN_CASSANDRA_*`).
- **HBase on a real server**: the HBase suite has run only on the fake REST server of its tests;
  `dajobe/hbase` (amd64 only) did not start under emulation on an arm64 machine (2026-11-07). Run
  it with `WIDECOLUMN_HBASE_URL` against a cluster or on an amd64 machine; the statuses and texts HBase gives
  for an unknown family and an empty scan are what the fake assumes, not yet seen.
- **Alibaba Cloud Tablestore**: `@leyyo/widecolumn-aliyun` when a project needs it.
