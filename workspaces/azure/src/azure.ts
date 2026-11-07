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
  RestError,
  TableClient,
  TableServiceClient,
  odata,
  type NamedKeyCredential,
  type TableServiceClientOptions,
  type TransactionAction,
} from '@azure/data-tables';
import type { SASCredential, TokenCredential } from '@azure/core-auth';

/**
 * The options of `.azure(...)`: the account by a connection string, or by its URL and a
 * credential; and the client options of `@azure/data-tables` as they are. For Azurite,
 * `clientOptions.allowInsecureConnection` is `true`.
 */
export type AzureTableOptions = (
  | {
      /** The connection string of the storage account or of Cosmos DB for Table. */
      readonly connectionString: string;
    }
  | {
      /** The table endpoint of the account: `https://<account>.table.core.windows.net`. */
      readonly url: string;
      /** The key, a SAS or a token of Microsoft Entra ID; none when the URL has a SAS. */
      readonly credential?: NamedKeyCredential | SASCredential | TokenCredential;
    }
) & {
  /** The client options of `@azure/data-tables`. */
  readonly clientOptions?: TableServiceClientOptions;
};

/** Options an Azure Table setup collects, by setup method. */
export interface AzureTableSetupOptions extends WidecolumnSetupOptions {
  readonly azure?: AzureTableOptions;
}

/** The setup of `AzureTableDatabase`: `.widecolumn(...)`, `.azure(...)`, `.attach()`. */
export class AzureTableSetup extends WidecolumnSetup<AzureTableDatabase, AzureTableSetupOptions> {
  /** The account and how to log in; required. */
  azure(options: AzureTableOptions): this {
    return this.set('azure', options);
  }
}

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
  408: WidecolumnUnavailableError,
  409: WidecolumnQueryError,
  412: WidecolumnQueryError,
  413: WidecolumnQueryError, // an entity or a batch too large
  429: WidecolumnQuotaError,
  500: WidecolumnDatabaseError,
  503: WidecolumnQuotaError, // ServerBusy: the throttling of the storage account
  504: WidecolumnUnavailableError,
};

/** The actions of one transaction at most. */
const BATCH = 100;

/** The characters a key of the Table service never holds, and `%`, which escapes them. */
const FORBIDDEN = '/\\#?%';

/**
 * Azure Table Storage and Azure Cosmos DB for Table on `@azure/data-tables`:
 * `AzureTableDatabase.create('profiles').azure({ connectionString }).attach()`. `native` is the
 * service client.
 *
 * A cell is an entity: the row key is its `PartitionKey`, `family:qualifier` its `RowKey` and its
 * bytes the property `value` (64 KiB at most). Rows sort by `PartitionKey`, so `scan` works; a
 * `put` of up to 100 cells is one transaction of the partition, a larger one several. The
 * characters `/ \ # ?`, the control characters and `%` are escaped in keys as `%XX`, so a range
 * over them may sort differently. Tables have no families; they are not checked.
 */
export class AzureTableDatabase extends WidecolumnDatabase<TableServiceClient> {
  private readonly _options: AzureTableOptions;
  private readonly _timeoutMs: number | undefined;
  private readonly _tables = new Map<string, TableClient>();

  /** The setup of an Azure Table database. */
  static create(name?: string): AzureTableSetup {
    return new AzureTableSetup(name, (o, n) => new AzureTableDatabase(n, o), ['azure']);
  }

  protected constructor(name: string | undefined, options: Readonly<AzureTableSetupOptions>) {
    super('azure', name);
    // attach() checks that .azure(...) was called.
    this._options = options.azure ?? { connectionString: '' };
    this._timeoutMs = options.widecolumn?.timeoutMs;
  }

  protected async open(): Promise<TableServiceClient> {
    const { clientOptions } = this._options;
    const client =
      'connectionString' in this._options
        ? TableServiceClient.fromConnectionString(this._options.connectionString, clientOptions)
        : this._options.credential === undefined
          ? new TableServiceClient(this._options.url, clientOptions)
          : new TableServiceClient(
              this._options.url,
              this._options.credential as NamedKeyCredential,
              clientOptions,
            );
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
    await this._submit(table, actions);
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
    const entities = this._client(table).listEntities<CellEntity>({
      queryOptions: { filter, select: ['RowKey'] },
      ...this._operation(),
    });
    for await (const entity of entities) {
      actions.push(['delete', { partitionKey, rowKey: entity.rowKey }]);
    }
    await this._submit(table, actions);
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
      if (e.statusCode === undefined) {
        // No answer: the request did not reach the service.
        return WidecolumnUnavailableError;
      }
      return STATUSES[e.statusCode] ?? WidecolumnDatabaseError;
    }
    if (e instanceof Error && e.name === 'AbortError') {
      return WidecolumnUnavailableError;
    }
    return undefined;
  }

  /** The client of a table, made once per table and connection. */
  private _client(table: string): TableClient {
    const found = this._tables.get(table);
    if (found !== undefined) {
      return found;
    }
    const { clientOptions } = this._options;
    const client =
      'connectionString' in this._options
        ? TableClient.fromConnectionString(this._options.connectionString, table, clientOptions)
        : this._options.credential === undefined
          ? new TableClient(this._options.url, table, clientOptions)
          : new TableClient(
              this._options.url,
              table,
              this._options.credential as NamedKeyCredential,
              clientOptions,
            );
    this._tables.set(table, client);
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

  /** Runs actions of one partition in transactions of at most 100 actions. */
  private async _submit(table: string, actions: readonly TransactionAction[]): Promise<void> {
    const client = this._client(table);
    for (let at = 0; at < actions.length; at += BATCH) {
      await client.submitTransaction(actions.slice(at, at + BATCH), this._operation());
    }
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
    return this._timeoutMs === undefined
      ? {}
      : { abortSignal: AbortSignal.timeout(this._timeoutMs) };
  }
}
