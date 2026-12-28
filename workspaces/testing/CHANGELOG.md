# Changelog

## 2.0.15 (2026-12-28)

leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 2.0.14 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 2.0.13 (2026-12-23)

widecolumn: testing and drivers need @leyyo/widecolumn 2.0.39

## 2.0.12 (2026-12-23)

widecolumn: timestamps and versions of a cell (findVersions, maxVersions) and a time to live per write or per family, refused clearly where a database lacks them (widecolumn-1, widecolumn-2)

## 2.0.11 (2026-12-18)

widecolumn-testing: peer @leyyo/widecolumn ^2.0.38

## 2.0.10 (2026-12-18)

widecolumn: counters with increment (widecolumn-3); fix Bigtable 8-byte counter cells

## 2.0.9 (2026-12-16)

Errors about a connection carry connection, driver and op (dsr.10.4)

## 2.0.8 (2026-12-16)

Scans page by page (after) and as a stream (widecolumn-5)

## 2.0.7 (2026-12-16)

putMany: many rows in one call (Bigtable MutateRows, HBase multi-row cell set) (widecolumn-6)

## 2.0.6 (2026-12-16)

Raise the floor on @leyyo/widecolumn 2.0.32 (findMany, readRows)

## 2.0.5 (2026-12-16)

findMany: many rows by key in one call (Bigtable keys, Cassandra IN) (widecolumn-4)

## 2.0.4 (2026-12-14)

Mark the Node.js-only packages: the node-only keyword and the runtime line of the README (key.1.8)
