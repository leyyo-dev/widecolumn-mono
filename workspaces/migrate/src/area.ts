import {
  createStepBooks,
  migrateRunner,
  stepFiles,
  type MigrateArea,
  type MigrateCheck,
  type MigrateReport,
} from '@leyyo/migrate';
import { widecolumns, type WidecolumnBase } from '@leyyo/widecolumn';
import { WidecolumnMigrateTarget } from './migrate-target.ts';

const books = createStepBooks<WidecolumnBase>('widecolumn');

/**
 * The migrations of the wide column connections, written in code:
 * `widecolumnMigrations.define({ connection, version, name, up })`; on Cassandra they run with the
 * CQL files of the connection, by version.
 */
export const widecolumnMigrations = books.migrations;

/**
 * The seeds of the wide column connections, written in code:
 * `widecolumnSeeds.define({ connection, environments, version, name, run })`.
 */
export const widecolumnSeeds = books.seeds;

/**
 * The wide column area of `@leyyo/migrate`: the attached connections of `@leyyo/widecolumn`, their
 * steps in code and, on Cassandra, their CQL files (`migrations/cassandra/{connection}/V001__x.cql`,
 * `seeds/cassandra/{connection}/{environment}/S001__x.cql`), under the lock of
 * `migrateLock` per connection.
 */
export const widecolumnArea: MigrateArea<WidecolumnBase, WidecolumnBase> = {
  area: 'widecolumn',
  migrations: widecolumnMigrations,
  seeds: widecolumnSeeds,
  /** The attached connections of the area. */
  connections: () => widecolumns.list(),
  /** The target of a connection: its lock, its history and how a step runs. */
  target: (db) => new WidecolumnMigrateTarget(db),
  /** The file steps of a connection. */
  files: (kind, db, environment) =>
    // Only Cassandra has a statement language; the other databases take steps in code.
    db.tech === 'cassandra'
      ? stepFiles.read(
          kind,
          db.name,
          environment === undefined ? [db.tech, db.name] : [db.tech, db.name, environment],
          'cql',
        )
      : [],
};

/** Runs the migrations and the seeds of the attached wide column connections. */
export interface WidecolumnMigrate {
  /**
   * Applies the pending migrations: of the connections `args` names (`--<tech> [name]`, repeated;
   * the name `main` when it is left out), or of every attached connection that has migrations.
   * @throws {DeveloperError} the developer errors of `migrateRunner.run` of `@leyyo/migrate`,
   * `leyyo.widecolumn.migrate.no-cql`.
   * @throws {MigrateLockTimeoutError} when another process held a connection's lock too long.
   * @throws {BaseError} the error of a failing step; the steps before it stay applied.
   */
  migrate(args?: readonly string[]): Promise<readonly MigrateReport[]>;
  /**
   * Applies the pending seeds of `DEPLOY_ENV`, selected as `migrate` selects.
   * @throws {DeveloperError} the developer errors of `migrate`.
   * @throws {BaseError} the error of a failing step; the steps before it stay applied.
   */
  seed(args?: readonly string[]): Promise<readonly MigrateReport[]>;
  /**
   * Checks the migrations of every attached connection that has some against its history, without
   * the lock: a step the history has and the code does not is logged as a warning (`The history
   * has steps the code does not`). `WidecolumnMigrateHost` runs it at bootstrap where the migrations
   * do not run. A history that cannot be read is logged at `debug` and skipped.
   * @throws {DeveloperError} the developer errors of the steps (`leyyo.migrate.duplicate-version`).
   */
  check(): Promise<readonly MigrateCheck[]>;
}

class WidecolumnMigrateImpl implements WidecolumnMigrate {
  migrate(args: readonly string[] = []): Promise<readonly MigrateReport[]> {
    return migrateRunner.run(widecolumnArea, 'migration', args);
  }

  seed(args: readonly string[] = []): Promise<readonly MigrateReport[]> {
    return migrateRunner.run(widecolumnArea, 'seed', args);
  }

  check(): Promise<readonly MigrateCheck[]> {
    return migrateRunner.check(widecolumnArea, 'migration');
  }
}

/** The migrations and the seeds of the attached wide column connections. */
export const widecolumnMigrate: WidecolumnMigrate = new WidecolumnMigrateImpl();

// `leyyo run widecolumn.migrate` and `leyyo run widecolumn.seed` (`leyyo migrate widecolumn`).
migrateRunner.defineTasks(widecolumnArea);
