import { DeveloperError } from '@leyyo/core';
import {
  WidecolumnAuthenticationError,
  WidecolumnDatabase,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnSetup,
  WidecolumnUnavailableError,
  type WidecolumnColumn,
  type WidecolumnErrorClass,
  type WidecolumnRawCells,
  type WidecolumnRawRow,
  type WidecolumnSetupOptions,
} from '@leyyo/widecolumn';
import { Client, errors, type DseClientOptions, type QueryOptions } from 'cassandra-driver';

/**
 * The options of `.cassandra(...)`: the client options of cassandra-driver as they are
 * (`contactPoints`, `localDataCenter`, `credentials`, `authProvider`, `sslOptions`, ...). The
 * `keyspace` is required: the tables of the connection live in it.
 */
export type CassandraOptions = DseClientOptions & { readonly keyspace: string };

/** Options a Cassandra setup collects, by setup method. */
export interface CassandraSetupOptions extends WidecolumnSetupOptions {
  readonly cassandra?: CassandraOptions;
}

/** The setup of `CassandraDatabase`: `.widecolumn(...)`, `.cassandra(...)`, `.attach()`. */
export class CassandraSetup extends WidecolumnSetup<CassandraDatabase, CassandraSetupOptions> {
  /** Where the cluster is, how to log in and the keyspace; required. */
  cassandra(options: CassandraOptions): this {
    return this.set('cassandra', options);
  }
}

/** The parameters of a CQL statement: positional (`?`, an array) or named (`:name`, an object). */
export type CassandraParams = readonly unknown[] | Readonly<Record<string, unknown>>;

/** What `execute` gives back. */
export interface CassandraResult<R = Record<string, unknown>> {
  /** The rows as cassandra-driver gives them; empty for a statement that returns none. */
  readonly rows: R[];
}

/** The server error codes of the native protocol. */
const CODES: Readonly<Record<number, WidecolumnErrorClass>> = {
  0x0100: WidecolumnAuthenticationError, // bad credentials
  0x1000: WidecolumnUnavailableError, // not enough replicas
  0x1001: WidecolumnQuotaError, // overloaded; also the throttling of Amazon Keyspaces
  0x1002: WidecolumnUnavailableError, // bootstrapping
  0x1100: WidecolumnUnavailableError, // write timeout
  0x1200: WidecolumnUnavailableError, // read timeout
  0x1400: WidecolumnQueryError, // function failure
  0x2000: WidecolumnQueryError, // syntax error
  0x2100: WidecolumnAuthenticationError, // unauthorized
  0x2200: WidecolumnQueryError, // invalid: an unknown table or column, a wrong type
  0x2300: WidecolumnQueryError, // config error
  0x2400: WidecolumnQueryError, // already exists
};

/**
 * Apache Cassandra and every database of its protocol (ScyllaDB, Amazon Keyspaces, Azure Cosmos
 * DB for Apache Cassandra, DataStax Astra) on cassandra-driver:
 * `CassandraDatabase.create('profiles').cassandra({ contactPoints, localDataCenter, keyspace }).attach()`.
 *
 * The rows of the base live in tables of one shape, a wide row per key:
 * `(key text, family text, qualifier text, value blob, PRIMARY KEY ((key), family, qualifier))`,
 * which `createTable` creates; a row is one partition, so a `put` is atomic. Rows are spread by a
 * hash of their key, so `scan` is refused (`hasScan` is `false`), and families are not checked.
 * Any other table is reached with `execute` and CQL.
 */
export class CassandraDatabase extends WidecolumnDatabase<Client> {
  override readonly hasScan = false;
  private readonly _options: CassandraOptions;
  private readonly _query: QueryOptions;

  /** The setup of a Cassandra database. */
  static create(name?: string): CassandraSetup {
    return new CassandraSetup(name, (o, n) => new CassandraDatabase(n, o), ['cassandra']);
  }

  /** @throws {DeveloperError} `leyyo.widecolumn.cassandra.missing-keyspace`. */
  protected constructor(name: string | undefined, options: Readonly<CassandraSetupOptions>) {
    super('cassandra', name);
    // attach() checks that .cassandra(...) was called.
    this._options = options.cassandra ?? { keyspace: '' };
    if (this._options.keyspace === '') {
      throw new DeveloperError(
        'leyyo.widecolumn.cassandra.missing-keyspace',
        'A Cassandra connection needs the keyspace its tables live in',
        { database: this.name },
      );
    }
    const timeoutMs = options.widecolumn?.timeoutMs;
    this._query = { prepare: true, ...(timeoutMs === undefined ? {} : { readTimeout: timeoutMs }) };
  }

  /**
   * Runs one CQL statement, prepared, with its parameters: `?` with an array, `:name` with an
   * object. For the tables of the application, which the row methods do not reach.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  async execute<R = Record<string, unknown>>(
    cql: string,
    params?: CassandraParams,
  ): Promise<CassandraResult<R>> {
    const native = this.getOpenNative('execute');
    try {
      const result = await native.execute(cql, params as unknown[] | undefined, this._query);
      return { rows: ((result.rows as unknown[] | undefined) ?? []) as R[] };
    } catch (e) {
      throw this.mapError(e, 'execute');
    }
  }

  protected async open(): Promise<Client> {
    const client = new Client(this._options);
    try {
      await client.connect();
    } catch (e) {
      await client.shutdown().catch(() => undefined);
      throw e;
    }
    return client;
  }

  protected async shut(native: Client): Promise<void> {
    await native.shutdown();
  }

  protected async check(native: Client): Promise<void> {
    await native.execute('SELECT release_version FROM system.local', [], this._query);
  }

  protected async makeTable(native: Client, table: string): Promise<void> {
    await native.execute(
      `CREATE TABLE IF NOT EXISTS ${this._quote(table)} (key text, family text, qualifier text, ` +
        'value blob, PRIMARY KEY ((key), family, qualifier))',
      [],
      { ...this._query, prepare: false },
    );
  }

  protected async removeTable(native: Client, table: string): Promise<void> {
    await native.execute(`DROP TABLE IF EXISTS ${this._quote(table)}`, [], {
      ...this._query,
      prepare: false,
    });
  }

  protected async readRow(
    native: Client,
    table: string,
    key: string,
  ): Promise<WidecolumnRawRow | undefined> {
    // The whole partition is read; the base keeps the columns asked for.
    const result = await native.execute(
      `SELECT family, qualifier, value FROM ${this._quote(table)} WHERE key = ?`,
      [key],
      this._query,
    );
    const cells: Record<string, Record<string, Uint8Array>> = {};
    for (const row of result.rows) {
      const family = row['family'] as string;
      const value = row['value'] as Uint8Array | null;
      cells[family] ??= {};
      cells[family][row['qualifier'] as string] =
        value === null ? new Uint8Array() : new Uint8Array(value);
    }
    return Object.keys(cells).length === 0 ? undefined : { key, cells };
  }

  protected async writeRow(
    native: Client,
    table: string,
    key: string,
    cells: WidecolumnRawCells,
  ): Promise<void> {
    const query = `INSERT INTO ${this._quote(table)} (key, family, qualifier, value) VALUES (?, ?, ?, ?)`;
    const queries: { query: string; params: unknown[] }[] = [];
    for (const [family, values] of cells) {
      for (const [qualifier, value] of values) {
        queries.push({ query, params: [key, family, qualifier, Buffer.from(value)] });
      }
    }
    // One partition: an unlogged batch is atomic and isolated.
    await native.batch(queries, { ...this._query, logged: false });
  }

  protected async removeRow(
    native: Client,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<void> {
    const from = `DELETE FROM ${this._quote(table)} WHERE key = ?`;
    if (columns.length === 0) {
      await native.execute(from, [key], this._query);
      return;
    }
    const queries = columns.map(({ family, qualifier }) =>
      qualifier === undefined
        ? { query: `${from} AND family = ?`, params: [key, family] }
        : { query: `${from} AND family = ? AND qualifier = ?`, params: [key, family, qualifier] },
    );
    await native.batch(queries, { ...this._query, logged: false });
  }

  protected scanRows(): Promise<WidecolumnRawRow[]> {
    // hasScan is false: the base refuses scan before it gets here.
    return Promise.resolve([]);
  }

  protected errorClassOf(e: unknown): WidecolumnErrorClass | undefined {
    if (e instanceof errors.NoHostAvailableError || e instanceof errors.OperationTimedOutError) {
      return WidecolumnUnavailableError;
    }
    if (e instanceof errors.BusyConnectionError) {
      return WidecolumnQuotaError;
    }
    if (e instanceof errors.AuthenticationError) {
      return WidecolumnAuthenticationError;
    }
    if (e instanceof errors.ArgumentError || e instanceof errors.NotSupportedError) {
      return WidecolumnQueryError;
    }
    return e instanceof errors.ResponseError ? CODES[e.code] : undefined;
  }

  /** A table name as a quoted identifier, so its case is kept. */
  private _quote(table: string): string {
    return `"${table.replaceAll('"', '""')}"`;
  }
}
