# Changelog

## 2.0.28 (2026-12-28)

leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 2.0.27 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 2.0.26 (2026-12-24)

READMEs: the lists of environment keys, errors, codes and literals written by leyyo-build lists and checked with the others (broker-11)

## 2.0.25 (2026-12-23)

real-server fixes: an HBase prefix scan sends a key range; the VictoriaMetrics suite flushes before it reads (widecolumn-188, timeseries-216)

## 2.0.24 (2026-12-23)

tests: suites against real servers record their run with vitestKit.useRealRun (site-33)

## 2.0.23 (2026-12-23)

widecolumn: testing and drivers need @leyyo/widecolumn 2.0.39

## 2.0.22 (2026-12-23)

widecolumn: timestamps and versions of a cell (findVersions, maxVersions) and a time to live per write or per family, refused clearly where a database lacks them (widecolumn-1, widecolumn-2)

## 2.0.21 (2026-12-16)

Errors about a connection carry connection, driver and op (dsr.10.4)

## 2.0.20 (2026-12-16)

Scans page by page (after) and as a stream (widecolumn-5)

## 2.0.19 (2026-12-16)

putMany: many rows in one call (Bigtable MutateRows, HBase multi-row cell set) (widecolumn-6)

## 2.0.18 (2026-12-14)

Add the since records of the config keys
