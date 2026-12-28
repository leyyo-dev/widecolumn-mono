# Changelog

## 2.0.34 (2026-12-28)

leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 2.0.33 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 2.0.32 (2026-12-25)

widecolumn: putIf decides on what a read sees; time limits of the drivers

## 2.0.31 (2026-12-23)

tests: suites against real servers record their run with vitestKit.useRealRun (site-33)

## 2.0.30 (2026-12-23)

widecolumn: testing and drivers need @leyyo/widecolumn 2.0.39

## 2.0.29 (2026-12-23)

widecolumn: timestamps and versions of a cell (findVersions, maxVersions) and a time to live per write or per family, refused clearly where a database lacks them (widecolumn-1, widecolumn-2)

## 2.0.28 (2026-12-18)

widecolumn: counters with increment (widecolumn-3); fix Bigtable 8-byte counter cells

## 2.0.27 (2026-12-16)

Scans page by page (after) and as a stream (widecolumn-5)

## 2.0.26 (2026-12-16)

putMany: many rows in one call (Bigtable MutateRows, HBase multi-row cell set) (widecolumn-6)

## 2.0.25 (2026-12-16)

Raise the floor on @leyyo/widecolumn 2.0.32 (findMany, readRows)

## 2.0.24 (2026-12-16)

findMany: many rows by key in one call (Bigtable keys, Cassandra IN) (widecolumn-4)

## 2.0.23 (2026-12-14)

Mark the Node.js-only packages: the node-only keyword and the runtime line of the README (key.1.8)
