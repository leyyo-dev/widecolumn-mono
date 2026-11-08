import { logger, type HookSet } from '@leyyo/core';
import {
  WidecolumnAuthenticationError,
  WidecolumnBase,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnSetup,
  WidecolumnUnavailableError,
  type WidecolumnColumn,
  type WidecolumnErrorClass,
  type WidecolumnRange,
  type WidecolumnRawCells,
  type WidecolumnRawRow,
  type WidecolumnHook,
  type WidecolumnSettings,
} from '@leyyo/widecolumn';
import { Bigtable, type BigtableOptions, type Instance, type Row } from '@google-cloud/bigtable';
import {
  WidecolumnBigtableConfig,
  type WidecolumnBigtableOptions,
} from './config/bigtable.config.ts';

/**
 * The library's own options of `.native(...)`: the client options of `@google-cloud/bigtable`
 * (`credentials`, `keyFilename`, gRPC settings). The project, the app profile and the endpoint are
 * the options'.
 */
export type WidecolumnBigtableNative = Omit<
  BigtableOptions,
  'projectId' | 'appProfileId' | 'apiEndpoint'
>;

/**
 * The setup of `WidecolumnBigtable`: `.configure(...)`, `.native(...)` with the client options of
 * `@google-cloud/bigtable`, `.attach()`.
 */
export class WidecolumnBigtableSetup extends WidecolumnSetup<
  WidecolumnBigtable,
  WidecolumnBigtableOptions,
  WidecolumnBigtableOptions,
  WidecolumnBigtableNative
> {}

const log = logger.named('leyyo.widecolumn.bigtable');

/** The keys of the client's options that the options of the connection set. */
const OWN_KEYS = ['projectId', 'appProfileId', 'apiEndpoint'] as const;

/** A filter of `@google-cloud/bigtable`, in its object form. */
type Filter = Record<string, unknown> | Filter[];

/** The cells of a row as `@google-cloud/bigtable` gives them with `decode: false`. */
type RowData = Record<string, Record<string, { value: Uint8Array | string }[]>>;

/** The gRPC status codes of Google's APIs. */
const CODES: Readonly<Record<number, WidecolumnErrorClass>> = {
  1: WidecolumnUnavailableError, // cancelled
  3: WidecolumnQueryError, // invalid argument: an unknown family, a value too large
  4: WidecolumnUnavailableError, // deadline exceeded
  5: WidecolumnQueryError, // not found: an unknown table
  6: WidecolumnQueryError, // already exists
  7: WidecolumnAuthenticationError, // permission denied
  8: WidecolumnQuotaError, // resource exhausted
  9: WidecolumnQueryError, // failed precondition
  10: WidecolumnUnavailableError, // aborted
  11: WidecolumnQueryError, // out of range
  14: WidecolumnUnavailableError, // unavailable
  16: WidecolumnAuthenticationError, // unauthenticated
};

/** The characters RE2 reads as syntax. */
const RE2_SYNTAX = /[\\^$.|?*+()[\]{}]/g;

/**
 * Google Cloud Bigtable on `@google-cloud/bigtable`:
 * `WidecolumnBigtable.create().configure(WIDECOLUMN_BIGTABLE_CONFIG).attach()` reads
 * `WIDECOLUMN_BIGTABLE_*`, `.configure({ projectId, instanceId })` takes the options. `native` is
 * the instance. Families keep one version of a cell (the garbage collection rule of
 * `createTable`), and reads take the latest one. A `put` is one atomic mutation of the row.
 */
export class WidecolumnBigtable extends WidecolumnBase<Instance, WidecolumnBigtableOptions> {
  private readonly _library: WidecolumnBigtableNative;

  /** The setup of a Bigtable connection. */
  static create(name?: string): WidecolumnBigtableSetup {
    return new WidecolumnBigtableSetup(
      name,
      (settings, n, library, hooks) => new WidecolumnBigtable(n, settings, library, hooks),
      WidecolumnBigtableConfig,
    );
  }

  protected constructor(
    name: string,
    settings: WidecolumnSettings<WidecolumnBigtableOptions, WidecolumnBigtableOptions>,
    library: WidecolumnBigtableNative | undefined,
    hooks?: HookSet<WidecolumnHook>,
  ) {
    super('bigtable', name, settings, library, hooks);
    this._library = library ?? {};
  }

  /** The call options of every request: the timeout of the options. */
  private get _gax(): { timeout: number } | undefined {
    const timeoutMs = this.timeoutMs;
    return timeoutMs === undefined ? undefined : { timeout: timeoutMs };
  }

  protected async open(): Promise<Instance> {
    const { projectId, instanceId, appProfileId, apiEndpoint } = this.resolved();
    for (const key of OWN_KEYS) {
      if ((this._library as BigtableOptions)[key] !== undefined) {
        log.warn(`${key} of .native(...) is overridden by the options`, { database: this.name });
      }
    }
    const client: BigtableOptions = {
      ...this._library,
      ...(projectId === undefined ? {} : { projectId }),
      ...(appProfileId === undefined ? {} : { appProfileId }),
      ...(apiEndpoint === undefined ? {} : { apiEndpoint }),
    };
    const instance = new Bigtable(client).instance(instanceId);
    try {
      await this.check(instance);
    } catch (e) {
      await instance.bigtable.close().catch(() => undefined);
      throw e;
    }
    return instance;
  }

  protected async shut(native: Instance): Promise<void> {
    await native.bigtable.close();
  }

  protected async check(native: Instance): Promise<void> {
    await native.getTables({ view: 'name', pageSize: 1, ...this._gaxOption() });
  }

  protected async makeTable(
    native: Instance,
    table: string,
    families: readonly string[],
  ): Promise<void> {
    try {
      await native.createTable(table, {
        families: families.map((name) => ({ name, rule: { versions: 1 } })),
        ...this._gaxOption(),
      });
    } catch (e) {
      if (this._codeOf(e) !== 6) {
        throw e;
      }
    }
  }

  protected async removeTable(native: Instance, table: string): Promise<void> {
    try {
      await native.table(table).delete(this._gax);
    } catch (e) {
      if (this._codeOf(e) !== 5) {
        throw e;
      }
    }
  }

  protected async readRow(
    native: Instance,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<WidecolumnRawRow | undefined> {
    const [rows] = await native.table(table).getRows({
      keys: [key],
      filter: this._filterOf(columns),
      decode: false,
      ...this._gaxOption(),
    });
    const row = rows[0];
    return row === undefined ? undefined : this._rowOf(row);
  }

  protected async writeRow(
    native: Instance,
    table: string,
    key: string,
    cells: WidecolumnRawCells,
  ): Promise<void> {
    const data: Record<string, Record<string, Buffer>> = {};
    for (const [family, values] of cells) {
      data[family] = {};
      for (const [qualifier, value] of values) {
        data[family][qualifier] = Buffer.from(value);
      }
    }
    await native.table(table).mutate({ key, data, method: 'insert' }, this._gaxOption());
  }

  protected async removeRow(
    native: Instance,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<void> {
    const row = native.table(table).row(key);
    if (columns.length === 0) {
      await row.delete(this._gax);
      return;
    }
    await row.deleteCells(
      columns.map((c) => (c.qualifier === undefined ? c.family : `${c.family}:${c.qualifier}`)),
      this._gax,
    );
  }

  protected async scanRows(
    native: Instance,
    table: string,
    range: WidecolumnRange,
  ): Promise<WidecolumnRawRow[]> {
    const { prefix, start, end, limit, columns } = range;
    const [rows] = await native.table(table).getRows({
      ...(prefix === undefined ? {} : { prefix }),
      ...(start === undefined && end === undefined
        ? {}
        : {
            ranges: [
              {
                ...(start === undefined ? {} : { start: { value: start, inclusive: true } }),
                ...(end === undefined ? {} : { end: { value: end, inclusive: false } }),
              },
            ],
          }),
      limit,
      filter: this._filterOf(columns),
      decode: false,
      ...this._gaxOption(),
    });
    return rows.map((r) => this._rowOf(r));
  }

  protected errorClassOf(e: unknown): WidecolumnErrorClass | undefined {
    const code = this._codeOf(e);
    return code === undefined ? undefined : CODES[code];
  }

  /** `gaxOptions` with the timeout of the connection, when it has one. */
  private _gaxOption(): { gaxOptions?: { timeout: number } } {
    return this._gax === undefined ? {} : { gaxOptions: this._gax };
  }

  /** The latest cell of every column, of the columns asked for when there are any. */
  private _filterOf(columns: readonly WidecolumnColumn[]): Filter {
    const latest: Filter = { column: { cellLimit: 1 } };
    if (columns.length === 0) {
      return latest;
    }
    // A chain is an array; the columns are joined by interleave.
    const each = columns.map(({ family, qualifier }): Filter[] => {
      const byFamily = { family: `^${this._literal(family)}$` };
      return qualifier === undefined
        ? [byFamily]
        : [byFamily, { column: `^${this._literal(qualifier)}$` }];
    });
    const [first] = each;
    return each.length === 1 && first !== undefined
      ? [...first, latest]
      : [{ interleave: each }, latest];
  }

  /** A name as an RE2 pattern that matches only itself. */
  private _literal(name: string): string {
    return name.replace(RE2_SYNTAX, '\\$&');
  }

  /** A row of the library as a row of the base. */
  private _rowOf(row: Row): WidecolumnRawRow {
    const cells: Record<string, Record<string, Uint8Array>> = {};
    for (const [family, qualifiers] of Object.entries(row.data as RowData)) {
      for (const [qualifier, versions] of Object.entries(qualifiers)) {
        const value = versions[0]?.value;
        if (value === undefined) {
          continue;
        }
        cells[family] ??= {};
        cells[family][qualifier] =
          typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
      }
    }
    const id: unknown = row.id;
    const key = typeof id === 'string' ? id : new TextDecoder().decode(id as Uint8Array);
    return { key, cells };
  }

  /**
   * The gRPC status code of an error of the library; for a failed mutation (`PartialFailureError`)
   * that of its first entry.
   */
  private _codeOf(e: unknown): number | undefined {
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    if ('code' in e && typeof e.code === 'number') {
      return e.code;
    }
    if ('errors' in e && Array.isArray(e.errors)) {
      return this._codeOf((e.errors as unknown[])[0]);
    }
    return undefined;
  }
}
