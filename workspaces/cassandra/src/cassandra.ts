import {
  DeveloperError,
  logger,
  transportPolicy,
  type HookSet,
  type TransportTls,
} from '@leyyo/core';
import {
  WidecolumnAuthenticationError,
  WidecolumnBase,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnSetup,
  WidecolumnTimeoutError,
  WidecolumnUnavailableError,
  type WidecolumnColumn,
  type WidecolumnErrorClass,
  type WidecolumnRawCells,
  type WidecolumnRawCheck,
  type WidecolumnRawRow,
  type WidecolumnRawVersionedRow,
  type WidecolumnRawWrite,
  type WidecolumnHook,
  type WidecolumnSettings,
} from '@leyyo/widecolumn';
// Types only: the library is loaded when the connection opens (`open`).
import type { Client, DseClientOptions, QueryOptions } from 'cassandra-driver';
import {
  WidecolumnCassandraConfig,
  type WidecolumnCassandraOptions,
} from './config/cassandra.config.ts';

/**
 * The library's own options of `.native(...)`: cassandra-driver's client options (TLS, policies,
 * pooling, socket options, an `authProvider`). The nodes, the data center, the keyspace and the
 * credentials are the options'.
 */
export type WidecolumnCassandraNative = Omit<
  DseClientOptions,
  'contactPoints' | 'localDataCenter' | 'keyspace' | 'credentials'
>;

/**
 * The setup of `WidecolumnCassandra`: `.configure(...)`, `.native(...)` with the client options of
 * cassandra-driver, `.attach()`.
 */
export class WidecolumnCassandraSetup extends WidecolumnSetup<
  WidecolumnCassandra,
  WidecolumnCassandraOptions,
  WidecolumnCassandraOptions,
  WidecolumnCassandraNative
> {}

const log = logger.named('leyyo.widecolumn.WidecolumnCassandra');

/**
 * The cells a read of a row asks for at a time (the driver's own default page); a wider row is
 * read in further pages, never cut off.
 */
const READ_PAGE_ROWS = 5000;

/** The most rows `execute` reads when the options give no `executeMaxRows`. */
export const WIDECOLUMN_CASSANDRA_EXECUTE_MAX_ROWS = 100_000;

/**
 * The timeouts of one connection after which the driver drops it as defunct and opens another
 * (`socketOptions.defunctReadTimeoutThreshold`). The library's own 64 keeps a connection that
 * stopped answering in the pool for up to 64 more timed-out requests; `.native({ socketOptions:
 * { defunctReadTimeoutThreshold } })` overrides it.
 */
export const WIDECOLUMN_CASSANDRA_DEFUNCT_READ_TIMEOUT_THRESHOLD = 3;

/** The keys of the client's options that the options of the connection set. */
const OWN_KEYS = ['contactPoints', 'localDataCenter', 'keyspace', 'credentials'] as const;

/** The parameters of a CQL statement: positional (`?`, an array) or named (`:name`, an object). */
export type WidecolumnCassandraParams = readonly unknown[] | Readonly<Record<string, unknown>>;

/** What `execute` gives back. */
export interface WidecolumnCassandraResult<R = Record<string, unknown>> {
  /** The rows as cassandra-driver gives them; empty for a statement that returns none. */
  readonly rows: R[];
}

/** The base class of every error of cassandra-driver, by name. */
const DRIVER_ERROR = 'DriverError';

/** An error of cassandra-driver as the mapping reads it. */
interface DriverError extends Error {
  /** The server code of a `ResponseError`. */
  readonly code?: unknown;
  /** The errors of the hosts a `NoHostAvailableError` tried, by address. */
  readonly innerErrors?: unknown;
}

/** The server error codes of the native protocol. */
const CODES: Readonly<Record<number, WidecolumnErrorClass>> = {
  0x0100: WidecolumnAuthenticationError, // bad credentials
  // Answers of the coordinator to one statement: the connection is up, so never unavailable.
  0x1000: WidecolumnTimeoutError, // not enough replicas
  0x1001: WidecolumnQuotaError, // overloaded; also the throttling of Amazon Keyspaces
  0x1002: WidecolumnTimeoutError, // bootstrapping
  0x1100: WidecolumnTimeoutError, // write timeout
  0x1200: WidecolumnTimeoutError, // read timeout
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
 * `WidecolumnCassandra.create().configure(WIDECOLUMN_CASSANDRA_CONFIG).attach()` reads
 * `WIDECOLUMN_CASSANDRA_*`, `.configure({ contactPoints, localDataCenter, keyspace })` takes the
 * options.
 *
 * The rows of the base live in tables of one shape, a wide row per key:
 * `(key text, family text, qualifier text, value blob, PRIMARY KEY ((key), family, qualifier))`,
 * which `createTable` creates; a row is one partition, so a `put` is atomic. Rows are spread by a
 * hash of their key, so `scan` is refused (`hasScan` is `false`), and families are not checked.
 * A write takes a timestamp (`USING TIMESTAMP`, in microseconds) and a time to live (`USING TTL`);
 * a cell keeps one version, read with its write time by `findVersions`, and the table has no
 * families of its own, so a family has neither versions nor a time to live (`hasVersions` and
 * `hasFamilyTtl` are `false`). Any other table is reached with `execute` and CQL.
 */
export class WidecolumnCassandra extends WidecolumnBase<Client, WidecolumnCassandraOptions> {
  override readonly hasScan = false;
  override readonly hasTimestamps = true;
  override readonly hasCellTtl = true;
  private readonly _library: WidecolumnCassandraNative;
  private _queryOptions: QueryOptions | undefined;

  /** The setup of a Cassandra connection. */
  static create(name?: string): WidecolumnCassandraSetup {
    return new WidecolumnCassandraSetup(
      name,
      (settings, n, library, hooks) => new WidecolumnCassandra(n, settings, library, hooks),
      WidecolumnCassandraConfig,
    );
  }

  protected constructor(
    name: string,
    settings: WidecolumnSettings<WidecolumnCassandraOptions, WidecolumnCassandraOptions>,
    library: WidecolumnCassandraNative | undefined,
    hooks?: HookSet<WidecolumnHook>,
  ) {
    super('cassandra', name, settings, library, hooks);
    this._library = library ?? {};
    // Options given in code are checked at attach; a config section when it is read.
    if ('options' in settings) {
      this._checkTransport(settings.options);
    }
  }

  /**
   * The options of the config, checked by the transport policy when they are read (at start).
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  protected override toOptions(values: WidecolumnCassandraOptions): WidecolumnCassandraOptions {
    this._checkTransport(values);
    return values;
  }

  /**
   * Reports every contact point to the transport policy of `@leyyo/core` (common-1660): off
   * loopback the connection goes with TLS and the certificate verified (the password of the
   * plain-text authenticator goes as it is otherwise), unless it has an exception (`insecure`).
   * `sslOptions: { rejectUnauthorized: false }` of `.native(...)` reads `unverified`.
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  private _checkTransport(options: WidecolumnCassandraOptions): void {
    const ssl = this._sslOf(options);
    // cassandra-driver turns rejectUnauthorized off unless it is given (`connection.js`).
    const tls: TransportTls =
      ssl === undefined ? 'none' : ssl.rejectUnauthorized === true ? 'verified' : 'unverified';
    for (const point of options.contactPoints) {
      transportPolicy.check({
        kind: 'cassandra',
        name: this.name,
        address: point,
        tls,
        hasCredentials: options.user !== undefined || this._library.authProvider !== undefined,
        insecure: options.insecure,
        setting:
          'WIDECOLUMN_CASSANDRA_SSL, the sslOptions of .native(...) (a private CA: sslOptions: { ca }), or WIDECOLUMN_CASSANDRA_INSECURE_REASON',
      });
    }
  }

  /**
   * The `sslOptions` of cassandra-driver: none with `ssl: false`; with `ssl: true` the ones of
   * `.native(...)` over `rejectUnauthorized: true` (the driver turns the check off by default);
   * when `ssl` is missing, the same as `true` when a contact point is off loopback, else the ones
   * of `.native(...)` as they are.
   */
  private _sslOf(
    options: WidecolumnCassandraOptions,
  ): NonNullable<WidecolumnCassandraNative['sslOptions']> | undefined {
    const own = this._library.sslOptions;
    if (options.ssl === false) {
      return undefined;
    }
    const isOff = options.contactPoints.some((i) => !transportPolicy.isLoopback(i));
    return options.ssl === true || isOff ? { rejectUnauthorized: true, ...own } : own;
  }

  /**
   * The options of every statement: prepared, with the timeout of the options as the driver's
   * `readTimeout`. A missing one keeps the driver's own (12 s), which already bounds every request;
   * `0` turns it off.
   */
  private get _query(): QueryOptions {
    if (this._queryOptions === undefined) {
      const timeoutMs = this.resolved().timeoutMs;
      this._queryOptions = {
        prepare: true,
        ...(timeoutMs === undefined ? {} : { readTimeout: timeoutMs }),
      };
    }
    return this._queryOptions;
  }

  /**
   * Runs one CQL statement, prepared, with its parameters: `?` with an array, `:name` with an
   * object. For the tables of the application, which the row methods do not reach. Every page of
   * the result is read (5000 rows a page), up to `executeMaxRows` (100 000 by default); a result
   * above it fails instead of coming back cut off.
   * @throws {WidecolumnQueryError} when the result has more rows than `executeMaxRows`.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  execute<R = Record<string, unknown>>(
    cql: string,
    params?: WidecolumnCassandraParams,
  ): Promise<WidecolumnCassandraResult<R>> {
    // Measured like the row methods: an optional connection that is down fails at once, and the
    // result tells the connection its state.
    return this.measure('execute', async () => {
      const native = this.getOpenNative('execute');
      const given = this.resolved().executeMaxRows ?? WIDECOLUMN_CASSANDRA_EXECUTE_MAX_ROWS;
      const max = given > 0 ? given : Infinity;
      const rows: R[] = [];
      let pageState: string | undefined;
      try {
        do {
          const result = await native.execute(cql, params as unknown[] | undefined, {
            ...this._query,
            fetchSize: READ_PAGE_ROWS,
            ...(pageState === undefined ? {} : { pageState }),
          });
          for (const row of (result.rows as unknown[] | undefined) ?? []) {
            rows.push(row as R);
          }
          if (rows.length > max) {
            throw new WidecolumnQueryError({
              connection: this.name,
              driver: this.tech,
              op: 'execute',
              max,
            });
          }
          // Typed as a string, but `null` after the last page.
          const next: unknown = result.pageState;
          pageState = typeof next === 'string' && next !== '' ? next : undefined;
        } while (pageState !== undefined);
      } catch (e) {
        throw this.mapError(e, 'execute');
      }
      return { rows };
    });
  }

  /**
   * Loads cassandra-driver, creates the client and connects; the options win over `.native(...)`, and `.native(...)` over
   * the driver's defaults (`WIDECOLUMN_CASSANDRA_DEFUNCT_READ_TIMEOUT_THRESHOLD`).
   * @throws {DeveloperError} `leyyo.widecolumn.cassandra.missing-keyspace`.
   */
  protected async open(): Promise<Client> {
    const { contactPoints, localDataCenter, keyspace, user, password } = this.resolved();
    if (keyspace === '') {
      throw new DeveloperError(
        'leyyo.widecolumn.cassandra.missing-keyspace',
        'A Cassandra connection needs the keyspace its tables live in',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The tables of a connection live in one keyspace; the driver creates and reads them there and has no default.',
          fix: `Give the "${this.name}" connection a keyspace: .configure({ contactPoints, localDataCenter, keyspace: 'app' }), or set WIDECOLUMN_CASSANDRA_KEYSPACE (WIDECOLUMN_CASSANDRA_{NAME}_KEYSPACE for a name other than main) with .configure(WIDECOLUMN_CASSANDRA_CONFIG).`,
        },
      );
    }
    this.checkLimitOption('executeMaxRows', this.resolved().executeMaxRows);
    this.warnOverridden(this._library, OWN_KEYS);
    if (user !== undefined && this._library.authProvider !== undefined) {
      log.warn('authProvider of .native(...) is overridden by the user of the options', {
        database: this.name,
      });
    }
    const { auth, Client } = await import('cassandra-driver');
    // TLS by default off loopback (common-1660); `ssl: false` drops the sslOptions of .native(...).
    // TLS by default off loopback (common-1660); `ssl: false` drops the sslOptions of .native(...).
    const sslOptions = this._sslOf(this.resolved());
    const library = Object.fromEntries(
      Object.entries(this._library).filter(([k]) => k !== 'sslOptions'),
    ) as WidecolumnCassandraNative;
    const client = new Client({
      ...library,
      ...(sslOptions === undefined ? {} : { sslOptions }),
      socketOptions: {
        defunctReadTimeoutThreshold: WIDECOLUMN_CASSANDRA_DEFUNCT_READ_TIMEOUT_THRESHOLD,
        ...this._library.socketOptions,
      },
      contactPoints: [...contactPoints],
      localDataCenter,
      keyspace,
      ...(user === undefined
        ? {}
        : { authProvider: new auth.PlainTextAuthProvider(user, password ?? '') }),
    });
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
    // The whole partition is read, page by page (one `execute` gives only the first page of
    // `fetchSize` rows); the base keeps the columns asked for.
    const cql = `SELECT family, qualifier, value FROM ${this._quote(table)} WHERE key = ?`;
    const cells: Record<string, Record<string, Uint8Array>> = {};
    let pageState: string | undefined;
    do {
      const result = await native.execute(cql, [key], {
        ...this._query,
        fetchSize: READ_PAGE_ROWS,
        ...(pageState === undefined ? {} : { pageState }),
      });
      for (const row of result.rows) {
        const family = row['family'] as string;
        const value = row['value'] as Uint8Array | null;
        cells[family] ??= {};
        cells[family][row['qualifier'] as string] =
          value === null ? new Uint8Array() : new Uint8Array(value);
      }
      // Typed as a string, but `null` after the last page.
      const next: unknown = result.pageState;
      pageState = typeof next === 'string' && next !== '' ? next : undefined;
    } while (pageState !== undefined);
    return Object.keys(cells).length === 0 ? undefined : { key, cells };
  }

  /**
   * The one version of every cell with its write time (`WRITETIME`, microseconds, given in
   * milliseconds). A cell whose time to live is over is a tombstone the server never gives.
   */
  protected async readVersions(
    native: Client,
    table: string,
    key: string,
  ): Promise<WidecolumnRawVersionedRow | undefined> {
    const cql = `SELECT family, qualifier, value, WRITETIME(value) AS written FROM ${this._quote(table)} WHERE key = ?`;
    const cells: WidecolumnRawVersionedRow['cells'] = {};
    let pageState: string | undefined;
    do {
      const result = await native.execute(cql, [key], {
        ...this._query,
        fetchSize: READ_PAGE_ROWS,
        ...(pageState === undefined ? {} : { pageState }),
      });
      for (const row of result.rows) {
        const family = row['family'] as string;
        const value = row['value'] as Uint8Array | null;
        // A Long of the library; null for a cell without a value.
        const written = row['written'] as { toString(): string } | null;
        cells[family] ??= {};
        cells[family][row['qualifier'] as string] = [
          {
            value: value === null ? new Uint8Array() : new Uint8Array(value),
            timestampMs: written === null ? 0 : Math.floor(Number(written.toString()) / 1000),
          },
        ];
      }
      const next: unknown = result.pageState;
      pageState = typeof next === 'string' && next !== '' ? next : undefined;
    } while (pageState !== undefined);
    return Object.keys(cells).length === 0 ? undefined : { key, cells };
  }

  protected override async readRows(
    native: Client,
    table: string,
    keys: readonly string[],
  ): Promise<readonly WidecolumnRawRow[]> {
    // One query with `IN` on the partition key, page by page; the base keeps the columns asked for.
    const marks = keys.map(() => '?').join(', ');
    const cql = `SELECT key, family, qualifier, value FROM ${this._quote(table)} WHERE key IN (${marks})`;
    const rows = new Map<string, Record<string, Record<string, Uint8Array>>>();
    let pageState: string | undefined;
    do {
      const result = await native.execute(cql, [...keys], {
        ...this._query,
        fetchSize: READ_PAGE_ROWS,
        ...(pageState === undefined ? {} : { pageState }),
      });
      for (const row of result.rows) {
        const key = row['key'] as string;
        const family = row['family'] as string;
        const value = row['value'] as Uint8Array | null;
        const cells = rows.get(key) ?? {};
        rows.set(key, cells);
        cells[family] ??= {};
        cells[family][row['qualifier'] as string] =
          value === null ? new Uint8Array() : new Uint8Array(value);
      }
      const next: unknown = result.pageState;
      pageState = typeof next === 'string' && next !== '' ? next : undefined;
    } while (pageState !== undefined);
    return [...rows].map(([key, cells]) => ({ key, cells }));
  }

  protected async writeRow(
    native: Client,
    table: string,
    key: string,
    cells: WidecolumnRawCells,
    write: WidecolumnRawWrite = {},
  ): Promise<void> {
    const { timestampMs, ttlSeconds } = write;
    const insert = `INSERT INTO ${this._quote(table)} (key, family, qualifier, value) VALUES (?, ?, ?, ?)`;
    const query = ttlSeconds === undefined ? insert : `${insert} USING TTL ?`;
    const queries: { query: string; params: unknown[] }[] = [];
    for (const [family, values] of cells) {
      for (const [qualifier, value] of values) {
        const params: unknown[] = [key, family, qualifier, Buffer.from(value)];
        queries.push({
          query,
          params: ttlSeconds === undefined ? params : [...params, ttlSeconds],
        });
      }
    }
    // One partition: an unlogged batch is atomic and isolated. The timestamp of the batch is the
    // write time of its cells, in microseconds (`USING TIMESTAMP` of every statement).
    await native.batch(queries, {
      ...this._query,
      logged: false,
      ...(timestampMs === undefined ? {} : { timestamp: timestampMs * 1000 }),
    });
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

  protected async writeRowIf(
    native: Client,
    table: string,
    key: string,
    check: WidecolumnRawCheck,
    cells: WidecolumnRawCells,
  ): Promise<boolean> {
    const name = this._quote(table);
    const where = 'WHERE key = ? AND family = ? AND qualifier = ?';
    const written = cells.get(check.family)?.get(check.qualifier);
    // A lightweight transaction on the cell of the check: a missing cell is `value = null` (a
    // cell it does not write gets null, which leaves it missing), a value is compared as bytes.
    const condition =
      check.value === undefined
        ? {
            query: `UPDATE ${name} SET value = ? ${where} IF value = null`,
            params: [
              written === undefined ? null : Buffer.from(written),
              key,
              check.family,
              check.qualifier,
            ],
          }
        : {
            query: `UPDATE ${name} SET value = ? ${where} IF value = ?`,
            params: [
              Buffer.from(written ?? check.value),
              key,
              check.family,
              check.qualifier,
              Buffer.from(check.value),
            ],
          };
    const insert = `INSERT INTO ${name} (key, family, qualifier, value) VALUES (?, ?, ?, ?)`;
    const queries = [condition];
    for (const [family, values] of cells) {
      for (const [qualifier, value] of values) {
        if (family !== check.family || qualifier !== check.qualifier) {
          queries.push({ query: insert, params: [key, family, qualifier, Buffer.from(value)] });
        }
      }
    }
    // One partition: a conditional batch applies all of it or none, by the condition.
    const result = await native.batch(queries, { ...this._query, prepare: true });
    return result.wasApplied();
  }

  protected async removeRowIf(
    native: Client,
    table: string,
    key: string,
    check: WidecolumnRawCheck & { readonly value: Uint8Array },
    columns: readonly WidecolumnColumn[],
  ): Promise<boolean> {
    const from = `DELETE FROM ${this._quote(table)} WHERE key = ?`;
    const queries: { query: string; params: unknown[] }[] = [
      {
        query: `${from} AND family = ? AND qualifier = ? IF value = ?`,
        params: [key, check.family, check.qualifier, Buffer.from(check.value)],
      },
    ];
    if (columns.length === 0) {
      queries.push({ query: from, params: [key] });
    } else {
      for (const { family, qualifier } of columns) {
        queries.push(
          qualifier === undefined
            ? { query: `${from} AND family = ?`, params: [key, family] }
            : {
                query: `${from} AND family = ? AND qualifier = ?`,
                params: [key, family, qualifier],
              },
        );
      }
    }
    const result = await native.batch(queries, { ...this._query, prepare: true });
    return result.wasApplied();
  }

  protected scanRows(): Promise<WidecolumnRawRow[]> {
    // hasScan is false: the base refuses scan before it gets here.
    return Promise.resolve([]);
  }

  protected errorClassOf(e: unknown): WidecolumnErrorClass | undefined {
    const error = this._driverErrorOf(e);
    if (error === undefined) {
      return undefined;
    }
    switch (error.name) {
      case 'NoHostAvailableError':
        return this._noHostClassOf(error);
      case 'OperationTimedOutError':
        // The client's timeout of one request (readTimeout): the connection stays up.
        return WidecolumnTimeoutError;
      case 'BusyConnectionError':
        return WidecolumnQuotaError;
      case 'AuthenticationError':
        return WidecolumnAuthenticationError;
      case 'ArgumentError':
      case 'NotSupportedError':
        return WidecolumnQueryError;
      case 'ResponseError':
        return this._responseClassOf(error);
      default:
        return undefined;
    }
  }

  /**
   * An error of cassandra-driver: one that extends its `DriverError`, whose class name every error
   * of the library sets as its `name`. Matched by name, so the library need not be loaded to map
   * an error (it is loaded on open); `undefined` for any other error.
   */
  private _driverErrorOf(e: unknown): DriverError | undefined {
    if (!(e instanceof Error)) {
      return undefined;
    }
    for (
      let proto: unknown = Object.getPrototypeOf(e);
      proto !== null && proto !== Error.prototype;
      proto = Object.getPrototypeOf(proto)
    ) {
      if ((proto as { constructor?: { name?: unknown } }).constructor?.name === DRIVER_ERROR) {
        return e;
      }
    }
    return undefined;
  }

  /** The class of a `ResponseError` by the server code of the native protocol. */
  private _responseClassOf(e: DriverError): WidecolumnErrorClass | undefined {
    return typeof e.code === 'number' ? CODES[e.code] : undefined;
  }

  /**
   * The class of a `NoHostAvailableError` by the errors of the hosts it tried: every host busy
   * (each connection at `maxRequestsPerConnection`) is a limit, every host refusing the credentials
   * an authentication failure; neither marks the connection down. Anything else, or no host
   * tried, is unavailable.
   */
  private _noHostClassOf(e: DriverError): WidecolumnErrorClass {
    const inner = Object.values((e.innerErrors ?? {}) as Record<string, unknown>).map((i) =>
      this._driverErrorOf(i),
    );
    if (inner.length > 0 && inner.every((i) => i?.name === 'BusyConnectionError')) {
      return WidecolumnQuotaError;
    }
    if (
      inner.length > 0 &&
      inner.every(
        (i) =>
          i?.name === 'AuthenticationError' ||
          (i?.name === 'ResponseError' &&
            this._responseClassOf(i) === WidecolumnAuthenticationError),
      )
    ) {
      return WidecolumnAuthenticationError;
    }
    return WidecolumnUnavailableError;
  }

  /** A table name as a quoted identifier, so its case is kept. */
  private _quote(table: string): string {
    return `"${table.replaceAll('"', '""')}"`;
  }
}
