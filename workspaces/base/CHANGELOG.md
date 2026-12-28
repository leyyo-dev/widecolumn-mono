# Changelog

## 2.0.46 (2026-12-28)

leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 2.0.45 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 2.0.44 (2026-12-25)

widecolumn: putIf decides on what a read sees; time limits of the drivers

## 2.0.41 (2026-12-24)

READMEs: the lists of environment keys, errors, codes and literals written by leyyo-build lists and checked with the others (broker-11)

## 2.0.40 (2026-12-23)

a source attached after the start is opened, health-checked and closed (record-39)

## 2.0.39 (2026-12-23)

widecolumn: timestamps and versions of a cell (findVersions, maxVersions) and a time to live per write or per family, refused clearly where a database lacks them (widecolumn-1, widecolumn-2)

## 2.0.38 (2026-12-18)

widecolumn: counters with increment (widecolumn-3); fix Bigtable 8-byte counter cells

## 2.0.37 (2026-12-18)

Move the pool onto core's dataSourcePools (common-1980)

## 2.0.36 (2026-12-17)

Lazy part of the data-source contract suite (test-153)

## 2.0.35 (2026-12-16)

Errors about a connection carry connection, driver and op (dsr.10.4)

## 2.0.34 (2026-12-16)

Scans page by page (after) and as a stream (widecolumn-5)

## 2.0.33 (2026-12-16)

putMany: many rows in one call (Bigtable MutateRows, HBase multi-row cell set) (widecolumn-6)

## 2.0.32 (2026-12-16)

findMany: many rows by key in one call (Bigtable keys, Cassandra IN) (widecolumn-4)

## 2.0.31 (2026-12-16)

Host starts its connections with connections.startAll (llm-12)

## 2.0.30 (2026-12-11)

widecolumn: name the adapter whose close timed out
