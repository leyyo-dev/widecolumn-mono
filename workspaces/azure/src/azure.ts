import { DeveloperError, logger, type HookSet } from '@leyyo/core';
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
  type WidecolumnRawRow,
  type WidecolumnHook,
  type WidecolumnSettings,
} from '@leyyo/widecolumn';
import {
  RestError,
  TableClient,
  TableServiceClient,
  odata,
  type NamedKeyCredential,
  type TableServiceClientOptions,
  type TransactionAction,
} from '@azure/data-tables';
import {
  WidecolumnAzureConfig,
  type WidecolumnAzureConf,
  type WidecolumnAzureOptions,
} from './config/azure.config.ts';

const log = logger.named('leyyo.widecolumn.WidecolumnAzure');

/**
 * The setup of `WidecolumnAzure`: `.configure(...)`, `.native(...)` with the client options of
 * `@azure/data-tables` (for Azurite, `allowInsecureConnection: true`), `.attach()`.
 */
export class WidecolumnAzureSetup extends WidecolumnSetup<
  WidecolumnAzure,
  WidecolumnAzureOptions,
  WidecolumnAzureConf,
  TableServiceClientOptions
> {}

/** One cell as an entity. */
interface CellEntity {
  readonly partitionKey: string;
  readonly rowKey: string;
  readonly value?: Uint8Array;
}

/** The HTTP statuses of the Table service. */
const STATUSES: Readonly<Record<number, WidecolumnErrorClass>> = {
  400: WidecolumnQueryError,
  401: WidecolumnAuthenticationError,
  403: WidecolumnAuthenticationError,
  404: WidecolumnQueryError, // an unknown table
  408: WidecolumnTimeoutError,
  409: WidecolumnQueryError,
  412: WidecolumnQueryError,
  413: WidecolumnQueryError, // an entity or a batch too large
  429: WidecolumnQuotaError,
  500: WidecolumnDatabaseError,
  503: WidecolumnQuotaError, // ServerBusy: the throttling of the storage account
  504: WidecolumnTimeoutError,
};

/** The actions of one transaction at most. */
const BATCH = 100;

/** The payload of one transaction at most: 4 MiB, the limit of the service. */
const BATCH_BYTES = 4 * 1024 * 1024;

/**
 * What one action adds to a transaction besides its entity: the part's boundary and headers and
 * the URL, which repeats the keys percent-encoded; generous, so an estimate never falls short.
 */
const ACTION_OVERHEAD_BYTES = 1024;

/** The table clients a connection keeps when the options give no `maxTables`. */
export const WIDECOLUMN_AZURE_MAX_TABLES = 1000;

/** The characters a key of the Table service never holds, and `%`, which escapes them. */
const FORBIDDEN = '/\\#?%';

/**
 * Azure Table Storage and Azure Cosmos DB for Table on `@azure/data-tables`:
 * `WidecolumnAzure.create().configure(WIDECOLUMN_AZURE_CONFIG).attach()` reads `WIDECOLUMN_AZURE_*`,
 * `.configure({ connectionString })` takes the options. `native` is the
 * service client.
 *
 * A cell is an entity: the row key is its `PartitionKey`, `family:qualifier` its `RowKey` and its
 * bytes the property `value` (64 KiB at most). Rows sort by `PartitionKey`, so `scan` works; a
 * `put` of up to 100 cells is one transaction of the partition, a larger one several. The
 * characters `/ \ # ?`, the control characters and `%` are escaped in keys as `%XX`, so a range
 * over them may sort differently. Tables have no families; they are not checked.
 */
export class WidecolumnAzure extends WidecolumnBase<
  TableServiceClient,
  WidecolumnAzureOptions,
  WidecolumnAzureConf
> {
  private readonly _library: TableServiceClientOptions | undefined;
  private readonly _tables = new Map<string, TableClient>();
  private _tablesCapWarned = false;

  /** The setup of an Azure Table connection. */
  static create(name?: string): WidecolumnAzureSetup {
    return new WidecolumnAzureSetup(
      name,
      (settings, n, library, hooks) => new WidecolumnAzure(n, settings, library, hooks),
      WidecolumnAzureConfig,
    );
  }

  protected constructor(
    name: string,
    settings: WidecolumnSettings<WidecolumnAzureOptions, WidecolumnAzureConf>,
    library: TableServiceClientOptions | undefined,
    hooks?: HookSet<WidecolumnHook>,
  ) {
    super('azure', name, settings, library, hooks);
    this._library = library;
  }

  /**
   * Creates the service client from the connection string, or from the URL and its credential.
   * @throws {DeveloperError} `leyyo.widecolumn.azure.missing-account` without either.
   */
  protected async open(): Promise<TableServiceClient> {
    this.checkLimitOption('maxTables', this.resolved().maxTables);
    const { connectionString, url, credential } = this._account();
    const client =
      connectionString !== undefined
        ? TableServiceClient.fromConnectionString(connectionString, this._library)
        : credential === undefined
          ? new TableServiceClient(url, this._library)
          : new TableServiceClient(url, credential as NamedKeyCredential, this._library);
    await this.check(client);
    return client;
  }

  protected shut(): Promise<void> {
    // The clients hold no connection of their own.
    this._tables.clear();
    return Promise.resolve();
  }

  protected async check(native: TableServiceClient): Promise<void> {
    await native.listTables(this._operation()).byPage({ maxPageSize: 1 }).next();
  }

  protected async makeTable(native: TableServiceClient, table: string): Promise<void> {
    // The client answers a table that exists without an error.
    await native.createTable(table, this._operation());
  }

  protected async removeTable(native: TableServiceClient, table: string): Promise<void> {
    // The client answers a missing table without an error.
    await native.deleteTable(table, this._operation());
  }

  protected async readRow(
    _native: TableServiceClient,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<WidecolumnRawRow | undefined> {
    const filter = this._and(odata`PartitionKey eq ${this._escape(key)}`, this._filterOf(columns));
    const [row] = await this._rowsOf(table, filter, 1);
    return row;
  }

  protected async writeRow(
    _native: TableServiceClient,
    table: string,
    key: string,
    cells: WidecolumnRawCells,
  ): Promise<void> {
    const partitionKey = this._escape(key);
    const actions: TransactionAction[] = [];
    for (const [family, values] of cells) {
      for (const [qualifier, value] of values) {
        const rowKey = this._rowKeyOf(family, qualifier);
        actions.push([
          'upsert',
          { partitionKey, rowKey, value: Uint8Array.from(value) },
          'Replace',
        ]);
      }
    }
    await this._submit(table, actions, this._operation());
  }

  protected async removeRow(
    _native: TableServiceClient,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<void> {
    const partitionKey = this._escape(key);
    const filter = this._and(odata`PartitionKey eq ${partitionKey}`, this._filterOf(columns));
    const actions: TransactionAction[] = [];
    // One deadline over the listing and every transaction of the delete.
    const operation = this._operation();
    const entities = this._client(table).listEntities<CellEntity>({
      queryOptions: { filter, select: ['RowKey'] },
      ...operation,
    });
    for await (const entity of entities) {
      actions.push(['delete', { partitionKey, rowKey: entity.rowKey }]);
    }
    await this._submit(table, actions, operation);
  }

  protected async scanRows(
    _native: TableServiceClient,
    table: string,
    range: WidecolumnRange,
  ): Promise<WidecolumnRawRow[]> {
    const { prefix, limit, columns } = range;
    // On the escaped keys, which the service compares.
    const start = prefix === undefined ? this._escapeOf(range.start) : this._escape(prefix);
    const end =
      prefix === undefined ? this._escapeOf(range.end) : this._after(this._escape(prefix));
    const bounds = [
      start === undefined ? undefined : odata`PartitionKey ge ${start}`,
      end === undefined ? undefined : odata`PartitionKey lt ${end}`,
    ].filter((f) => f !== undefined);
    return this._rowsOf(table, this._and(bounds.join(' and '), this._filterOf(columns)), limit);
  }

  protected errorClassOf(e: unknown): WidecolumnErrorClass | undefined {
    if (e instanceof RestError) {
      if (e.statusCode === undefined && e.code === RestError.PARSE_ERROR) {
        // An answer that could not be read: the service answered, so it is not down.
        return WidecolumnDatabaseError;
      }
      if (e.statusCode === undefined) {
        // No answer: the request did not reach the service.
        return WidecolumnUnavailableError;
      }
      return STATUSES[e.statusCode] ?? WidecolumnDatabaseError;
    }
    if (e instanceof Error && e.name === 'AbortError') {
      // The abort signal of timeoutMs: that operation ran out of time.
      return WidecolumnTimeoutError;
    }
    return undefined;
  }

  /**
   * The client of a table, made once per table and connection. At most `maxTables` are kept; the
   * one used least recently is dropped first (it holds no connection) and made again on its next
   * use, with a warning logged once per connection.
   */
  private _client(table: string): TableClient {
    const found = this._tables.get(table);
    if (found !== undefined) {
      // Most recently used last.
      this._tables.delete(table);
      this._tables.set(table, found);
      return found;
    }
    const { connectionString, url, credential } = this._account();
    const client =
      connectionString !== undefined
        ? TableClient.fromConnectionString(connectionString, table, this._library)
        : credential === undefined
          ? new TableClient(url, table, this._library)
          : new TableClient(url, table, credential as NamedKeyCredential, this._library);
    this._tables.set(table, client);
    const given = this.resolved().maxTables ?? WIDECOLUMN_AZURE_MAX_TABLES;
    if (given > 0 && this._tables.size > given) {
      const [oldest] = this._tables.keys();
      if (oldest !== undefined) {
        this._tables.delete(oldest);
      }
      if (!this._tablesCapWarned) {
        this._tablesCapWarned = true;
        log.warn('More tables than maxTables are used; the oldest client is dropped', {
          database: this.name,
          max: given,
        });
      }
    }
    return client;
  }

  /**
   * The rows of the entities a filter selects, at most `limit` of them; the service gives them
   * sorted by `PartitionKey`, then `RowKey`.
   */
  private async _rowsOf(table: string, filter: string, limit: number): Promise<WidecolumnRawRow[]> {
    const rows: WidecolumnRawRow[] = [];
    let current: { key: string; cells: Record<string, Record<string, Uint8Array>> } | undefined;
    const entities = this._client(table).listEntities<CellEntity>({
      queryOptions: { filter, select: ['PartitionKey', 'RowKey', 'value'] },
      ...this._operation(),
    });
    for await (const entity of entities) {
      if (current?.key !== entity.partitionKey) {
        if (rows.length === limit) {
          break;
        }
        current = { key: entity.partitionKey, cells: {} };
        rows.push(current);
      }
      const at = entity.rowKey.indexOf(':');
      const family = this._unescape(entity.rowKey.slice(0, at));
      current.cells[family] ??= {};
      current.cells[family][this._unescape(entity.rowKey.slice(at + 1))] = new Uint8Array(
        entity.value ?? [],
      );
    }
    return rows.map((r) => ({ key: this._unescape(r.key), cells: r.cells }));
  }

  /**
   * Runs actions of one partition in transactions of at most 100 actions and 4 MiB of payload;
   * an action larger than that alone goes in a transaction of its own, which the service refuses.
   * The transactions share the deadline of the operation (`timeoutMs` in total, never per
   * transaction).
   */
  private async _submit(
    table: string,
    actions: readonly TransactionAction[],
    operation: { abortSignal?: AbortSignal },
  ): Promise<void> {
    const client = this._client(table);
    for (const batch of this._batchesOf(actions)) {
      await client.submitTransaction(batch, operation);
    }
  }

  /** The actions split into transactions the service takes: by count and by payload. */
  private _batchesOf(actions: readonly TransactionAction[]): TransactionAction[][] {
    const batches: TransactionAction[][] = [];
    let batch: TransactionAction[] = [];
    let bytes = 0;
    for (const action of actions) {
      const size = this._sizeOf(action);
      if (batch.length > 0 && (batch.length === BATCH || bytes + size > BATCH_BYTES)) {
        batches.push(batch);
        batch = [];
        bytes = 0;
      }
      batch.push(action);
      bytes += size;
    }
    if (batch.length > 0) {
      batches.push(batch);
    }
    return batches;
  }

  /**
   * The bytes an action adds to the payload of a transaction, estimated from above: its keys
   * (in the JSON and percent-encoded in the URL), its value in base64, and the overhead.
   */
  private _sizeOf(action: TransactionAction): number {
    const entity = action[1] as Partial<CellEntity>;
    const keys =
      Buffer.byteLength(entity.partitionKey ?? '') + Buffer.byteLength(entity.rowKey ?? '');
    const value = entity.value === undefined ? 0 : Math.ceil(entity.value.byteLength / 3) * 4;
    return ACTION_OVERHEAD_BYTES + keys * 4 + value;
  }

  /** The filter of the columns on `RowKey`; empty for every column. */
  private _filterOf(columns: readonly WidecolumnColumn[]): string {
    if (columns.length === 0) {
      return '';
    }
    const each = columns.map(({ family, qualifier }) => {
      if (qualifier !== undefined) {
        return odata`RowKey eq ${this._rowKeyOf(family, qualifier)}`;
      }
      // Every RowKey of the family starts with `family:`; `;` comes right after `:`.
      const escaped = this._escape(family);
      return odata`(RowKey ge ${`${escaped}:`} and RowKey lt ${`${escaped};`})`;
    });
    return `(${each.join(' or ')})`;
  }

  /** Two filters joined with `and`; an empty one is left out. */
  private _and(left: string, right: string): string {
    return [left, right].filter((f) => f !== '').join(' and ');
  }

  /** The `RowKey` of a cell. */
  private _rowKeyOf(family: string, qualifier: string): string {
    return `${this._escape(family)}:${this._escape(qualifier)}`;
  }

  /** The first key after every key that starts with `prefix`. */
  private _after(prefix: string): string {
    const last = prefix.charCodeAt(prefix.length - 1);
    return `${prefix.slice(0, -1)}${String.fromCharCode(last + 1)}`;
  }

  /** A key as the service takes it: the forbidden and control characters and `%` as `%XX`. */
  private _escape(text: string): string {
    let escaped = '';
    for (const c of text) {
      const code = c.charCodeAt(0);
      const isControl = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
      escaped +=
        isControl || FORBIDDEN.includes(c)
          ? `%${code.toString(16).toUpperCase().padStart(2, '0')}`
          : c;
    }
    return escaped;
  }

  /** An escaped key, or `undefined`. */
  private _escapeOf(text: string | undefined): string | undefined {
    return text === undefined ? undefined : this._escape(text);
  }

  /** A key of the service as it was given. */
  private _unescape(text: string): string {
    return text.replace(/%([0-9A-F]{2})/g, (_m, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
  }

  /** The operation options: the timeout of the connection, when it has one. */
  private _operation(): { abortSignal?: AbortSignal } {
    const timeoutMs = this.timeoutMs;
    return timeoutMs === undefined ? {} : { abortSignal: AbortSignal.timeout(timeoutMs) };
  }

  /**
   * The account of the options: a connection string, or a URL with its credential.
   * @throws {DeveloperError} `leyyo.widecolumn.azure.missing-account` without either.
   */
  private _account():
    | { connectionString: string; url?: undefined; credential?: undefined }
    | {
        connectionString?: undefined;
        url: string;
        credential: WidecolumnAzureOptions['credential'];
      } {
    const { connectionString, url, credential } = this.resolved();
    if (connectionString !== undefined && connectionString !== '') {
      return { connectionString };
    }
    if (url === undefined || url === '') {
      throw new DeveloperError(
        'leyyo.widecolumn.azure.missing-account',
        'An Azure Table connection needs a connection string or the URL of its account',
        {
          database: this.name,
          hint: 'The Table service client is made from the connection string of the account, or from its table endpoint with a credential (a SAS in the URL, an account key or a token).',
          fix: `Give the "${this.name}" connection one of them: set WIDECOLUMN_AZURE_CONNECTION_STRING or WIDECOLUMN_AZURE_URL (WIDECOLUMN_AZURE_{NAME}_* for a name other than main) and .configure(WIDECOLUMN_AZURE_CONFIG).\nOr in code: .configure({ url, credential: new AzureNamedKeyCredential(account, key) }).`,
        },
      );
    }
    return { url, credential };
  }
}
