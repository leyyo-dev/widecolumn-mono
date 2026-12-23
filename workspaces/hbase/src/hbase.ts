import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
import {
  WidecolumnAuthenticationError,
  WidecolumnBase,
  WidecolumnDatabaseError,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnSetup,
  WidecolumnTimeoutError,
  WidecolumnUnavailableError,
  type WidecolumnColumn,
  type WidecolumnErrorClass,
  type WidecolumnRange,
  type WidecolumnRawCells,
  type WidecolumnRawCheck,
  type WidecolumnRawFamily,
  type WidecolumnRawRow,
  type WidecolumnRawVersionedRow,
  type WidecolumnRawWrite,
  type WidecolumnHook,
  type WidecolumnSettings,
} from '@leyyo/widecolumn';
import { HttpClient, HttpClientNetworkError, HttpClientTimeoutError } from '@leyyo/http';
import {
  WidecolumnHbaseConfig,
  type WidecolumnHbaseConf,
  type WidecolumnHbaseOptions,
} from './config/hbase.config.ts';

/** The setup of `WidecolumnHbase`: `.configure(...)`, `.attach()`. */
export class WidecolumnHbaseSetup extends WidecolumnSetup<
  WidecolumnHbase,
  WidecolumnHbaseOptions,
  WidecolumnHbaseConf
> {}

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

/** Every version a family keeps: the most the REST server's `v` takes (a Java `int`). */
const ALL_VERSIONS = 2_147_483_647;

/** The schema of a table in the REST server's JSON. */
interface HbaseSchema {
  readonly ColumnSchema?: readonly { readonly name: string }[];
}

/** The status of the REST server when the check of a check-and-put or check-and-delete failed. */
const NOT_MODIFIED = 304;

/** HTTP statuses of the REST server. */
const STATUSES: Readonly<Record<number, WidecolumnErrorClass>> = {
  400: WidecolumnQueryError,
  401: WidecolumnAuthenticationError,
  403: WidecolumnAuthenticationError,
  404: WidecolumnQueryError,
  429: WidecolumnQuotaError,
  502: WidecolumnUnavailableError,
  503: WidecolumnUnavailableError,
  504: WidecolumnTimeoutError,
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
 * `WidecolumnHbase.create().configure(WIDECOLUMN_HBASE_CONFIG).attach()` reads `WIDECOLUMN_HBASE_*`,
 * `.configure({ url })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-axios`). A `put` is one atomic mutation of the row, with the
 * timestamp given (`timestampMs`, the `timestamp` of each cell) or the region server's clock. A
 * family keeps the versions and the time to live of `createTable` (`VERSIONS` and `TTL` of its
 * schema); HBase itself leaves versions past the number and cells past the time out of every
 * read, so the driver filters nothing. `findVersions` reads with `?v=`. The REST server has no time
 * to live per write (`hasCellTtl` is `false`). `putIf` and `deleteIf` are the REST
 * server's check-and-put and check-and-delete (`PUT /<table>/<row>?check=put|delete`, the last cell
 * of the cell set is the cell to compare), atomic on the region server. A cell that must be missing
 * is checked with an empty value, which HBase reads as "missing or empty": a cell that holds empty
 * bytes counts as missing too.
 */
export class WidecolumnHbase extends WidecolumnBase<
  HttpClient,
  WidecolumnHbaseOptions,
  WidecolumnHbaseConf
> {
  override readonly hasTimestamps = true;
  override readonly hasVersions = true;
  override readonly hasFamilyTtl = true;

  /** The setup of an HBase connection. */
  static create(name?: string): WidecolumnHbaseSetup {
    return new WidecolumnHbaseSetup(
      name,
      (settings, n, _native, hooks) => new WidecolumnHbase(n, settings, hooks),
      WidecolumnHbaseConfig,
    );
  }

  protected constructor(
    name: string,
    settings: WidecolumnSettings<WidecolumnHbaseOptions, WidecolumnHbaseConf>,
    hooks?: HookSet<WidecolumnHook>,
  ) {
    super('hbase', name, settings, undefined, hooks);
  }

  protected async open(): Promise<HttpClient> {
    const {
      url,
      tokenProvider,
      headers,
      user,
      password,
      basicAuth: given,
      insecure,
    } = this.resolved();
    const basicAuth =
      given ?? (user === undefined ? undefined : { user, password: password ?? '' });
    // The provider of `@leyyo/http` always has a limit of its own, so a missing or `0` timeoutMs
    // leaves it to the provider; never the base's default.
    const ownMs = this.resolved().timeoutMs;
    const timeoutMs = ownMs !== undefined && ownMs > 0 ? ownMs : undefined;
    const client = new HttpClient({
      baseUrl: url,
      // A third party: no correlation id, no baggage, credentials only when they are given.
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      shouldSendToken: tokenProvider !== undefined || basicAuth !== undefined,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(tokenProvider === undefined ? {} : { tokenProvider }),
      ...(basicAuth === undefined ? {} : { basicAuth }),
      ...(headers === undefined ? {} : { headers }),
      // The transport policy decides at construction: https:// off loopback, else the exception.
      ...(insecure === undefined ? {} : { insecure }),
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
    families: readonly WidecolumnRawFamily[],
  ): Promise<void> {
    if (await this._hasTable(native, table)) {
      return;
    }
    await native.put(
      `${this._table(table)}/schema`,
      {
        name: this._qualified(table),
        ColumnSchema: families.map(({ name, maxVersions, ttlSeconds }) => ({
          name,
          VERSIONS: String(maxVersions),
          ...(ttlSeconds === undefined ? {} : { TTL: String(ttlSeconds) }),
        })),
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

  /**
   * The versions of the cells of a row, `?v=` of the REST server: at most `maxVersions` of a cell,
   * every version its family keeps without one.
   */
  protected async readVersions(
    native: HttpClient,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
    maxVersions: number | undefined,
  ): Promise<WidecolumnRawVersionedRow | undefined> {
    const path = `${this._table(table)}/${this._segment(key)}${this._columnPath(columns)}`;
    let cellSet: HbaseCellSet | undefined;
    try {
      const response = await native.get<HbaseCellSet | undefined>(path, {
        headers: JSON_HEADERS,
        query: { v: String(Math.min(maxVersions ?? ALL_VERSIONS, ALL_VERSIONS)) },
      });
      cellSet = response.body;
    } catch (e) {
      // 404 is a missing row, or a missing table, which is an error.
      if (this._statusOf(e) === 404 && (await this._hasTable(native, table))) {
        return undefined;
      }
      throw e;
    }
    const cells: WidecolumnRawVersionedRow['cells'] = {};
    for (const cell of cellSet?.Row?.[0]?.Cell ?? []) {
      const column = new TextDecoder().decode(this._bytes(cell.column));
      const at = column.indexOf(':');
      const family = column.slice(0, at);
      cells[family] ??= {};
      (cells[family][column.slice(at + 1)] ??= []).push({
        value: this._bytes(cell.$),
        timestampMs: cell.timestamp ?? 0,
      });
    }
    return Object.keys(cells).length === 0 ? undefined : { key, cells };
  }

  protected async writeRow(
    native: HttpClient,
    table: string,
    key: string,
    cells: WidecolumnRawCells,
    write: WidecolumnRawWrite = {},
  ): Promise<void> {
    const body: HbaseCellSet = {
      Row: [{ key: this._base64(key), Cell: this._cellsOf(cells, write) }],
    };
    await native.put(`${this._table(table)}/${this._segment(key)}`, body, {
      headers: JSON_HEADERS,
    });
  }

  protected override async writeRows(
    native: HttpClient,
    table: string,
    rows: readonly { readonly key: string; readonly cells: WidecolumnRawCells }[],
    write: WidecolumnRawWrite = {},
  ): Promise<void> {
    // One cell set of many rows; the REST server takes the keys from the body, not the path.
    const body: HbaseCellSet = {
      Row: rows.map((r) => ({ key: this._base64(r.key), Cell: this._cellsOf(r.cells, write) })),
    };
    await native.put(`${this._table(table)}/${this._segment('multi-row')}`, body, {
      headers: JSON_HEADERS,
    });
  }

  /**
   * Check-and-put of the REST server: the cells to write, then the cell to compare as the last one.
   * The server writes only when the check cell is among the cells written; when it is not, a check
   * of a value writes that value back (no change), while a check of a missing cell can't be sent.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-check` when the cell must be missing and the
   * cells don't write it.
   */
  protected async writeRowIf(
    native: HttpClient,
    table: string,
    key: string,
    check: WidecolumnRawCheck,
    cells: WidecolumnRawCells,
  ): Promise<boolean> {
    const { family, qualifier, value } = check;
    const cell = this._cellsOf(cells);
    if (!cells.get(family)?.has(qualifier)) {
      if (value === undefined) {
        throw new DeveloperError(
          'leyyo.widecolumn.invalid-check',
          'HBase checks a missing cell only when putIf writes that cell',
          {
            connection: this.name,
            driver: this.tech,
            column: `${family}:${qualifier}`,
            hint: "The check-and-put of the HBase REST server needs the checked cell among the cells it writes; a cell that must be missing can't be written back unchanged.",
            fix: "putIf(table, key, { column: 'lease:state', value: undefined }, { lease: { state: 'pod-1' } }) writes the cell it checks.",
          },
        );
      }
      cell.push(this._cellOf(family, qualifier, value));
    }
    cell.push(this._cellOf(family, qualifier, value ?? new Uint8Array()));
    return this._checked(native, table, key, 'put', cell);
  }

  /**
   * Check-and-delete of the REST server: the families and columns to delete, then the cell to
   * compare as the last one. A whole row is deleted as all the families of its table.
   */
  protected async removeRowIf(
    native: HttpClient,
    table: string,
    key: string,
    check: WidecolumnRawCheck & { readonly value: Uint8Array },
    columns: readonly WidecolumnColumn[],
  ): Promise<boolean> {
    const targets =
      columns.length > 0
        ? columns.map((c) => (c.qualifier === undefined ? c.family : `${c.family}:${c.qualifier}`))
        : await this._familiesOf(native, table);
    const cell: HbaseCell[] = targets.map((column) => ({ column: this._base64(column), $: '' }));
    cell.push(this._cellOf(check.family, check.qualifier, check.value));
    return this._checked(native, table, key, 'delete', cell);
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
    const { prefix, start, end, after, limit, columns } = range;
    // A prefix is sent as the range of its keys, [prefix, the first key after them): the scanner's
    // own prefix (`/<table>/<prefix>*`) only starts at the prefix and reads on to the end of the
    // table on HBase 2.1 (it filters by the prefix only together with a `filter` parameter).
    const path = `${this._table(table)}/*`;
    const query: Record<string, string | string[]> = { limit: String(limit) };
    // The smallest key after `after` in byte order is `after` with a 0 byte.
    const first = after === undefined ? (prefix ?? start) : `${after}\u0000`;
    if (first !== undefined) {
      query['startrow'] = first;
    }
    const last = prefix === undefined ? end : this._after(prefix);
    if (last !== undefined) {
      query['endrow'] = last;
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
      // A range without rows is an empty cell set (HBase 2.1); a server that answers 404 for it
      // is read the same way, a missing table apart.
      if (this._statusOf(e) === 404 && (await this._hasTable(native, table))) {
        return [];
      }
      throw e;
    }
  }

  /** The first key after every key that starts with `prefix`. */
  private _after(prefix: string): string {
    const last = prefix.charCodeAt(prefix.length - 1);
    return `${prefix.slice(0, -1)}${String.fromCharCode(last + 1)}`;
  }

  protected errorClassOf(e: unknown): WidecolumnErrorClass | undefined {
    if (e instanceof HttpClientTimeoutError) {
      // The timeout of one request: that operation fails, the connection stays up.
      return WidecolumnTimeoutError;
    }
    if (e instanceof HttpClientNetworkError) {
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

  /** Sends a check-and-put or check-and-delete; whether the check held (304 when it did not). */
  private async _checked(
    native: HttpClient,
    table: string,
    key: string,
    check: 'put' | 'delete',
    cell: readonly HbaseCell[],
  ): Promise<boolean> {
    const body: HbaseCellSet = { Row: [{ key: this._base64(key), Cell: cell }] };
    const response = await native.put(`${this._table(table)}/${this._segment(key)}`, body, {
      headers: JSON_HEADERS,
      query: { check },
    });
    return response.status !== NOT_MODIFIED;
  }

  /** The families of a table, from its schema. */
  private async _familiesOf(native: HttpClient, table: string): Promise<string[]> {
    const response = await native.get<HbaseSchema | undefined>(`${this._table(table)}/schema`, {
      headers: JSON_HEADERS,
    });
    return (response.body?.ColumnSchema ?? []).map((c) => c.name);
  }

  /** The cells of a row as the REST server's JSON, each with the timestamp of the write if any. */
  private _cellsOf(cells: WidecolumnRawCells, write: WidecolumnRawWrite = {}): HbaseCell[] {
    const { timestampMs } = write;
    const cell: HbaseCell[] = [];
    for (const [family, values] of cells) {
      for (const [qualifier, value] of values) {
        const one = this._cellOf(family, qualifier, value);
        cell.push(timestampMs === undefined ? one : { ...one, timestamp: timestampMs });
      }
    }
    return cell;
  }

  /** One cell as the REST server's JSON. */
  private _cellOf(family: string, qualifier: string, value: Uint8Array): HbaseCell {
    return { column: this._base64(`${family}:${qualifier}`), $: this._base64(value) };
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
    const { namespace } = this.resolved();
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
