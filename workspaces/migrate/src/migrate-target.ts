import { DeveloperError } from '@leyyo/core';
import {
  migrateLock,
  type MigrateHistoryRow,
  type MigrateKind,
  type MigrateSession,
  type MigrateStep,
  type MigrateTarget,
} from '@leyyo/migrate';
import { WidecolumnQueryError, type WidecolumnBase } from '@leyyo/widecolumn';
import { cqlSplitter } from './cql-splitter.ts';

/** The table of the history, on every connection. */
export const WIDECOLUMN_MIGRATE_TABLE = 'leyyo_migrations';
/** The row of the history: a cell per step in the family `step`. */
const HISTORY_KEY = 'history';
/** The kinds of steps, as the qualifiers of their history cells start. */
const KINDS: readonly MigrateKind[] = ['migration', 'seed'];

/** A connection that runs CQL, as `WidecolumnCassandra` does. */
interface CqlRunner {
  execute(cql: string): Promise<unknown>;
}

/**
 * The migrations of one wide column connection: the history in its `leyyo_migrations` table (one
 * row, a cell per step), the lock `migrateLock` of `@leyyo/migrate` (on `@leyyo/lock`, in the lock
 * store the application attaches), and the steps run on the connection: code on every database, CQL files on
 * Cassandra. There is no transaction across tables, so a failing step may leave part of its work
 * done (and not recorded): steps are written to run again (`createTable` and `IF NOT EXISTS` do).
 */
export class WidecolumnMigrateTarget implements MigrateTarget<WidecolumnBase> {
  readonly area = 'widecolumn';
  readonly tech: string;
  readonly name: string;

  constructor(private readonly _db: WidecolumnBase) {
    this.tech = _db.tech;
    this.name = _db.name;
  }

  /**
   * The history without the lock, read from its row of `leyyo_migrations`: an empty list while the
   * table is missing (the database refuses the read with `WidecolumnQueryError`), which it never
   * creates.
   */
  async applied(): Promise<readonly MigrateHistoryRow[]> {
    try {
      return await this._applied();
    } catch (e) {
      if (e instanceof WidecolumnQueryError) {
        return [];
      }
      throw e;
    }
  }

  /**
   * Holds the lock of the connection while `work` runs, with the history created when it is missing.
   * @throws {DeveloperError} when the application attached no lock store (`LockRecords`, `LockCache` or `locks.attach`).
   */
  async locked<T>(work: (session: MigrateSession<WidecolumnBase>) => Promise<T>): Promise<T> {
    return migrateLock.hold(
      async (held) => {
        // Under the lock, which is asked for first: a missing lock store is found at the start also
        // while an optional connection is down.
        await this._db.createTable(WIDECOLUMN_MIGRATE_TABLE, ['step']);
        return work({
          applied: () => this._applied(),
          apply: async (step: MigrateStep<WidecolumnBase>): Promise<number> => {
            // Another process may hold the lock by now: no step runs without it.
            await held.check();
            const startedAt = Date.now();
            await (step.text === undefined ? step.run?.(this._db) : this._runCql(step));
            const durationMs = Date.now() - startedAt;
            await this._db.put(WIDECOLUMN_MIGRATE_TABLE, HISTORY_KEY, {
              step: {
                [`${step.kind}:${String(step.version)}`]: JSON.stringify({
                  name: step.name,
                  checksum: step.checksum ?? null,
                  appliedAt: new Date(startedAt).toISOString(),
                  durationMs,
                }),
              },
            });
            return durationMs;
          },
        });
      },
      { connection: `${this.tech}/${this.name}` },
    );
  }

  /** The steps in the history row. */
  private async _applied(): Promise<readonly MigrateHistoryRow[]> {
    const row = await this._db.find(WIDECOLUMN_MIGRATE_TABLE, HISTORY_KEY, { columns: ['step'] });
    return Object.entries(row?.cells['step'] ?? {}).flatMap(([qualifier, json]) => {
      const [kind, version] = qualifier.split(':');
      if (!KINDS.includes(kind as MigrateKind) || version === undefined) {
        return [];
      }
      const value = JSON.parse(json) as { name?: unknown; checksum?: unknown };
      return [
        {
          kind: kind as MigrateKind,
          version: Number(version),
          name: String(value.name),
          checksum: typeof value.checksum === 'string' ? value.checksum : null,
        },
      ];
    });
  }

  /**
   * Runs the statements of a CQL file, one after another.
   * @throws {DeveloperError} `leyyo.widecolumn.migrate.no-cql` on a connection that runs no CQL.
   */
  private async _runCql(step: MigrateStep<WidecolumnBase>): Promise<void> {
    const runner = this._db as unknown as Partial<CqlRunner>;
    if (typeof runner.execute !== 'function') {
      throw new DeveloperError(
        'leyyo.widecolumn.migrate.no-cql',
        `${this.tech}/${this.name} runs no CQL: ${step.origin}`,
        {
          driver: this.tech,
          connection: this.name,
          origin: step.origin,
          hint: 'CQL files are steps of Cassandra (and ScyllaDB) connections only.',
          fix: 'Write the step in code: widecolumnMigrations.define({ connection, version, name, up: (db) => db.createTable(...) }).',
        },
      );
    }
    for (const statement of cqlSplitter.split(step.text ?? '')) {
      await runner.execute(statement);
    }
  }
}
