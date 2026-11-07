import { BaseError } from '@leyyo/core';
import {
  WidecolumnAuthenticationError,
  WidecolumnDatabase,
  WidecolumnDatabaseError,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnSetup,
  WidecolumnUnavailableError,
  type WidecolumnColumn,
  type WidecolumnErrorClass,
  type WidecolumnRange,
  type WidecolumnRawCells,
  type WidecolumnRawRow,
  type WidecolumnSetupOptions,
} from '@leyyo/widecolumn';
import {
  HttpClient,
  HttpClientNetworkError,
  HttpClientTimeoutError,
  type BasicAuthProvider,
  type BasicCredentials,
  type TokenProvider,
} from '@leyyo/http';

/** The options of `.hbase(...)`. */
export interface HbaseOptions {
  /** The address of the HBase REST server: `http://hbase-rest:8080`. */
  readonly url: string;
  /** The namespace of the tables; `default` when missing. */
  readonly namespace?: string;
  /** Gives the bearer token of every request, when the server takes one; or `basicAuth`. */
  readonly tokenProvider?: TokenProvider;
  /** The user and password of Basic auth, or a function that gives them; or `tokenProvider`. */
  readonly basicAuth?: BasicCredentials | BasicAuthProvider;
  /** Headers of every request; never `Authorization`. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** Options an HBase setup collects, by setup method. */
export interface HbaseSetupOptions extends WidecolumnSetupOptions {
  readonly hbase?: HbaseOptions;
}

/** The setup of `HbaseDatabase`: `.widecolumn(...)`, `.hbase(...)`, `.attach()`. */
export class HbaseSetup extends WidecolumnSetup<HbaseDatabase, HbaseSetupOptions> {
  /** Where the REST server is and how to reach it; required. */
  hbase(options: HbaseOptions): this {
    return this.set('hbase', options);
  }
}

/** A cell of the REST server's JSON: column and value in Base64. */
interface HbaseCell {
  readonly column: string;
  readonly $: string;
  readonly timestamp?: number;
}

/** A row of the REST server's JSON: key in Base64. */
interface HbaseRow {
  readonly key: string;
  readonly Cell?: readonly HbaseCell[];
}

/** The cell set of the REST server's JSON. */
interface HbaseCellSet {
  readonly Row?: readonly HbaseRow[];
}

/** HTTP statuses of the REST server. */
const STATUSES: Readonly<Record<number, WidecolumnErrorClass>> = {
  400: WidecolumnQueryError,
  401: WidecolumnAuthenticationError,
  403: WidecolumnAuthenticationError,
  404: WidecolumnQueryError,
  429: WidecolumnQuotaError,
  502: WidecolumnUnavailableError,
  503: WidecolumnUnavailableError,
  504: WidecolumnUnavailableError,
};

/** Exceptions of HBase, named in the text of an answer, that mean a wrong request. */
const QUERY_EXCEPTIONS = [
  'NoSuchColumnFamilyException',
  'TableNotFoundException',
  'TableNotEnabledException',
  'IllegalArgumentException',
];

/** Exceptions of HBase that mean a limit. */
const QUOTA_EXCEPTIONS = [
  'RpcThrottlingException',
  'CallQueueTooBigException',
  'QuotaExceededException',
];

/** JSON in both directions. */
const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/**
 * Apache HBase over its REST server (Stargate), through the `HttpClient` of `@leyyo/http`:
 * `HbaseDatabase.create('profiles').hbase({ url }).attach()`. The application attaches an
 * http-client provider (`@leyyo/http-axios`). Families keep one version of a cell (the schema of
 * `createTable`); a `put` is one atomic mutation of the row.
 */
export class HbaseDatabase extends WidecolumnDatabase<HttpClient> {
  private readonly _options: HbaseOptions;
  private readonly _timeoutMs: number | undefined;

  /** The setup of an HBase database. */
  static create(name?: string): HbaseSetup {
    return new HbaseSetup(name, (o, n) => new HbaseDatabase(n, o), ['hbase']);
  }

  protected constructor(name: string | undefined, options: Readonly<HbaseSetupOptions>) {
    super('hbase', name);
    // attach() checks that .hbase(...) was called.
    this._options = options.hbase ?? { url: '' };
    this._timeoutMs = options.widecolumn?.timeoutMs;
  }

  protected async open(): Promise<HttpClient> {
    const { url, tokenProvider, basicAuth, headers } = this._options;
    const client = new HttpClient({
      baseUrl: url,
      // A third party: no correlation id, no baggage, credentials only when they are given.
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      shouldSendToken: tokenProvider !== undefined || basicAuth !== undefined,
      ...(this._timeoutMs === undefined ? {} : { timeoutMs: this._timeoutMs }),
      ...(tokenProvider === undefined ? {} : { tokenProvider }),
      ...(basicAuth === undefined ? {} : { basicAuth }),
      ...(headers === undefined ? {} : { headers }),
    });
    await this.check(client);
    return client;
  }

  protected shut(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  protected async check(native: HttpClient): Promise<void> {
    await native.get('version/cluster', { headers: JSON_HEADERS });
  }

  protected async makeTable(
    native: HttpClient,
    table: string,
    families: readonly string[],
  ): Promise<void> {
    if (await this._hasTable(native, table)) {
      return;
    }
    await native.put(
      `${this._table(table)}/schema`,
      {
        name: this._qualified(table),
        ColumnSchema: families.map((name) => ({ name, VERSIONS: '1' })),
      },
      { headers: JSON_HEADERS },
    );
  }

  protected async removeTable(native: HttpClient, table: string): Promise<void> {
    if (await this._hasTable(native, table)) {
      await native.delete(`${this._table(table)}/schema`, { headers: JSON_HEADERS });
    }
  }

  protected async readRow(
    native: HttpClient,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<WidecolumnRawRow | undefined> {
    const path = `${this._table(table)}/${this._segment(key)}${this._columnPath(columns)}`;
    try {
      const response = await native.get<HbaseCellSet | undefined>(path, { headers: JSON_HEADERS });
      return this._rowsOf(response.body)[0];
    } catch (e) {
      // 404 is a missing row, or a missing table, which is an error.
      if (this._statusOf(e) === 404 && (await this._hasTable(native, table))) {
        return undefined;
      }
      throw e;
    }
  }

  protected async writeRow(
    native: HttpClient,
    table: string,
    key: string,
    cells: WidecolumnRawCells,
  ): Promise<void> {
    const cell: HbaseCell[] = [];
    for (const [family, values] of cells) {
      for (const [qualifier, value] of values) {
        cell.push({ column: this._base64(`${family}:${qualifier}`), $: this._base64(value) });
      }
    }
    const body: HbaseCellSet = { Row: [{ key: this._base64(key), Cell: cell }] };
    await native.put(`${this._table(table)}/${this._segment(key)}`, body, {
      headers: JSON_HEADERS,
    });
  }

  protected async removeRow(
    native: HttpClient,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<void> {
    const row = `${this._table(table)}/${this._segment(key)}`;
    // One family or column per request; a missing row or cell answers 404.
    const paths =
      columns.length === 0 ? [row] : columns.map((c) => `${row}${this._columnPath([c])}`);
    for (const path of paths) {
      try {
        await native.delete(path, { headers: JSON_HEADERS });
      } catch (e) {
        if (this._statusOf(e) !== 404 || !(await this._hasTable(native, table))) {
          throw e;
        }
      }
    }
  }

  protected async scanRows(
    native: HttpClient,
    table: string,
    range: WidecolumnRange,
  ): Promise<WidecolumnRawRow[]> {
    const { prefix, start, end, limit, columns } = range;
    const path = `${this._table(table)}/${prefix === undefined ? '' : this._segment(prefix)}*`;
    const query: Record<string, string | string[]> = { limit: String(limit) };
    if (start !== undefined) {
      query['startrow'] = start;
    }
    if (end !== undefined) {
      query['endrow'] = end;
    }
    if (columns.length > 0) {
      query['column'] = columns.map((c) =>
        c.qualifier === undefined ? c.family : `${c.family}:${c.qualifier}`,
      );
    }
    try {
      const response = await native.get<HbaseCellSet | undefined>(path, {
        headers: JSON_HEADERS,
        query,
      });
      return this._rowsOf(response.body);
    } catch (e) {
      // The scanner answers 404 for a range without rows.
      if (this._statusOf(e) === 404 && (await this._hasTable(native, table))) {
        return [];
      }
      throw e;
    }
  }

  protected errorClassOf(e: unknown): WidecolumnErrorClass | undefined {
    if (e instanceof HttpClientTimeoutError || e instanceof HttpClientNetworkError) {
      return WidecolumnUnavailableError;
    }
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const status = e.params['status'];
    if (typeof status !== 'number') {
      return undefined;
    }
    const body = e.sensitive['body'];
    const text = typeof body === 'string' ? body : '';
    if (QUERY_EXCEPTIONS.some((x) => text.includes(x))) {
      return WidecolumnQueryError;
    }
    if (QUOTA_EXCEPTIONS.some((x) => text.includes(x))) {
      return WidecolumnQuotaError;
    }
    // Any other error status of the server is a failure of the database.
    return STATUSES[status] ?? WidecolumnDatabaseError;
  }

  /** Whether a table exists. */
  private async _hasTable(native: HttpClient, table: string): Promise<boolean> {
    try {
      await native.get(`${this._table(table)}/schema`, { headers: JSON_HEADERS });
      return true;
    } catch (e) {
      if (this._statusOf(e) === 404) {
        return false;
      }
      throw e;
    }
  }

  /** The path segment of a table, with its namespace. */
  private _table(table: string): string {
    return this._segment(this._qualified(table));
  }

  /** A table name with its namespace, when the connection has one. */
  private _qualified(table: string): string {
    const { namespace } = this._options;
    return namespace === undefined || namespace === 'default' ? table : `${namespace}:${table}`;
  }

  /** The path of the columns of a read or a delete: `/f,g:q`; empty for every column. */
  private _columnPath(columns: readonly WidecolumnColumn[]): string {
    if (columns.length === 0) {
      return '';
    }
    const each = columns.map((c) =>
      c.qualifier === undefined
        ? this._segment(c.family)
        : `${this._segment(c.family)}:${this._segment(c.qualifier)}`,
    );
    return `/${each.join(',')}`;
  }

  /** A text as one path segment; `,` too, which separates columns. */
  private _segment(text: string): string {
    return encodeURIComponent(text).replaceAll('*', '%2A');
  }

  /** The rows of a cell set. */
  private _rowsOf(cellSet: HbaseCellSet | undefined): WidecolumnRawRow[] {
    return (cellSet?.Row ?? []).map((row) => {
      const cells: Record<string, Record<string, Uint8Array>> = {};
      for (const cell of row.Cell ?? []) {
        const column = new TextDecoder().decode(this._bytes(cell.column));
        const at = column.indexOf(':');
        const family = column.slice(0, at);
        cells[family] ??= {};
        cells[family][column.slice(at + 1)] = this._bytes(cell.$);
      }
      return { key: new TextDecoder().decode(this._bytes(row.key)), cells };
    });
  }

  /** Text or bytes in Base64. */
  private _base64(value: string | Uint8Array): string {
    return Buffer.from(value).toString('base64');
  }

  /** The bytes of a Base64 text. */
  private _bytes(base64: string): Uint8Array {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }

  /** The HTTP status of an error of `HttpClient`. */
  private _statusOf(e: unknown): number | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? status : undefined;
  }
}
