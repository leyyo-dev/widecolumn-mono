# Changelog

## 2.0.25 (2026-12-28)

leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 2.0.24 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 2.0.23 (2026-12-24)

migrate: the history is made under the lock, so a missing lock store is found at start also while an optional source is down (document-t349, widecolumn-t203)

## 2.0.22 (2026-12-24)

migrate: an optional source that is down at start stops nothing, its steps run on its return

## 2.0.21 (2026-12-24)

migrate: a source attached after the migrate pass of the bootstrap is migrated before its seeds (record-39)

## 2.0.20 (2026-12-24)

the warning of a late source is logged instead of refused (migrate.late.source)

## 2.0.19 (2026-12-23)

a source attached after the start is opened, health-checked and closed (record-39)

## 2.0.18 (2026-12-23)

tests: suites against real servers record their run with vitestKit.useRealRun (site-33)

## 2.0.17 (2026-12-18)

widecolumn-migrate: check the history at start where migrations don't run (migrate-43)

## 2.0.16 (2026-12-16)

Errors about a connection carry connection, driver and op (dsr.10.4)

## 2.0.15 (2026-12-11)

widecolumn: name the adapter whose close timed out

## 2.0.14 (2026-12-07)

Depend on the stable lock 2.0
