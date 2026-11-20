import { DeveloperError } from '@leyyo/core';
import {
  migrateLease,
  type LeaseStore,
  type MigrateHistoryRow,
  type MigrateKind,
  type MigrateSession,
  type MigrateStep,
  type MigrateTarget,
} from '@leyyo/migrate';
import type { WidecolumnBase } from '@leyyo/widecolumn';
import { cqlSplitter } from './cql-splitter.ts';

/** The table of the history and of the lease, on every connection. */
export const WIDECOLUMN_MIGRATE_TABLE = 'leyyo_migrations';
/** The row of the history: a cell per step in the family `step`. */
const HISTORY_KEY = 'history';
/** The row of the lease: one cell, `lease:state`, `{owner}|{until}`. */
const LEASE_KEY = 'lease';
const STATE = 'lease:state';
/** The kinds of steps, as the qualifiers of their history cells start. */
const KINDS: readonly MigrateKind[] = ['migration', 'seed'];

/** A connection that runs CQL, as `WidecolumnCassandra` does. */
interface CqlRunner {
  execute(cql: string): Promise<unknown>;
}

/**
 * The lease of a connection's migrations: one cell of the history table, taken while it is missing
 * or its holder's time is up, and moved on only from the value read (`putIf` and `deleteIf` of
 * `@leyyo/widecolumn`: a lightweight transaction, a check-and-put, `checkAndMutateRow`, an ETag), so
 * two processes never both hold it. Its time is the clock of the process that wrote it.
 */
class WidecolumnLeaseStore implements LeaseStore {
  constructor(private readonly _db: WidecolumnBase) {}

  async take(owner: string, until: number): Promise<boolean> {
    const state = `${owner}|${String(until)}`;
    const missing = { column: STATE, value: undefined };
    if (await this._db.putIf(WIDECOLUMN_MIGRATE_TABLE, LEASE_KEY, missing, this._cells(state))) {
      return true;
    }
    const now = await this._state();
    if (now === undefined || this._untilOf(now) > Date.now()) {
      // Given up just now (the next poll takes it), or still held.
      return false;
    }
    return this._db.putIf(
      WIDECOLUMN_MIGRATE_TABLE,
      LEASE_KEY,
      { column: STATE, value: now },
      this._cells(state),
    );
  }

  async renew(owner: string, until: number): Promise<boolean> {
    const now = await this._state();
    if (!now?.startsWith(`${owner}|`)) {
      return false;
    }
    return this._db.putIf(
      WIDECOLUMN_MIGRATE_TABLE,
      LEASE_KEY,
      { column: STATE, value: now },
      this._cells(`${owner}|${String(until)}`),
    );
  }

  async release(owner: string): Promise<void> {
    const now = await this._state();
    if (now?.startsWith(`${owner}|`) === true) {
      await this._db.deleteIf(WIDECOLUMN_MIGRATE_TABLE, LEASE_KEY, { column: STATE, value: now });
    }
  }

  /** The state of the lease now; `undefined` when nobody holds it. */
  private async _state(): Promise<string | undefined> {
    const row = await this._db.find(WIDECOLUMN_MIGRATE_TABLE, LEASE_KEY, { columns: [STATE] });
    return row?.cells['lease']?.['state'];
  }

  /** The time a state's lease runs out, in epoch milliseconds. */
  private _untilOf(state: string): number {
    return Number(state.slice(state.lastIndexOf('|') + 1));
  }

  /** The cells of a state. */
  private _cells(state: string): { readonly lease: { readonly state: string } } {
    return { lease: { state } };
  }
}

/**
 * The migrations of one wide column connection: the history in its `leyyo_migrations` table (one
 * row, a cell per step), the lock a lease cell there (`migrateLease` of `@leyyo/migrate` over
 * `putIf` / `deleteIf`), and the steps run on the connection: code on every database, CQL files on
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

  /** Holds the lock of the connection while `work` runs, with the history created when it is missing. */
  async locked<T>(work: (session: MigrateSession<WidecolumnBase>) => Promise<T>): Promise<T> {
    await this._db.createTable(WIDECOLUMN_MIGRATE_TABLE, ['step', 'lease']);
    return migrateLease.hold(
      new WidecolumnLeaseStore(this._db),
      (held) =>
        work({
          applied: () => this._applied(),
          apply: async (step: MigrateStep<WidecolumnBase>): Promise<number> => {
            // Another process may hold the lease by now: no step runs without it.
            held.check();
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
        }),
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
          tech: this.tech,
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
